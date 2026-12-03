import {
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Response } from 'express';
import { Subscription } from 'rxjs';
import { Repository } from 'typeorm';
import { AgentExecution } from '../../database/entities/agent-execution.entity';
import { Execution } from '../../database/entities/execution.entity';
import {
  ExecutionEventsService,
  ExecutionStreamEvent,
} from '../../redis/execution-events.service';

const HEARTBEAT_MS = 15_000;

interface Client {
  res: Response;
  /** Events received before the snapshot was sent; null once it has been. */
  pending: ExecutionStreamEvent[] | null;
}

/**
 * Keeps the open Server-Sent Events connections on this instance and forwards
 * execution events to them.
 *
 * Every message is a JSON object on the default `message` event:
 *  - `{ type: "snapshot", status: "connected", execution }` once, on connect
 *  - `{ type: "agent", agentId, status, output? }` when an agent changes status
 *  - `{ type: "execution", status, error? }` when the execution changes status
 */
@Injectable()
export class StreamService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(StreamService.name);
  private readonly clients = new Map<number, Set<Client>>();
  private subscription?: Subscription;
  private heartbeat?: NodeJS.Timeout;

  constructor(
    private readonly events: ExecutionEventsService,
    @InjectRepository(Execution)
    private readonly executions: Repository<Execution>,
    @InjectRepository(AgentExecution)
    private readonly agentExecutions: Repository<AgentExecution>,
  ) {}

  onModuleInit() {
    this.subscription = this.events.events$.subscribe((event) =>
      this.forward(event),
    );
    // Comment lines keep idle connections open through proxies and load balancers.
    this.heartbeat = setInterval(() => {
      for (const set of this.clients.values()) {
        for (const { res } of set) res.write(': ping\n\n');
      }
    }, HEARTBEAT_MS);
  }

  onModuleDestroy() {
    this.subscription?.unsubscribe();
    clearInterval(this.heartbeat);
    for (const set of this.clients.values()) {
      for (const { res } of set) res.end();
    }
    this.clients.clear();
  }

  async open(
    userId: number,
    executionId: number,
    res: Response,
  ): Promise<void> {
    const execution = await this.executions.findOneBy({
      id: executionId,
      user_id: userId,
    });
    if (!execution) {
      throw new NotFoundException(`Execution ${executionId} not found`);
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    // Stops nginx from buffering the stream.
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();

    // Register before reading the snapshot so no event can slip through the
    // gap, but hold events back until the snapshot has been sent. Replaying an
    // event the snapshot already reflects is harmless.
    const client: Client = { res, pending: [] };
    const set = this.clients.get(executionId) ?? new Set<Client>();
    set.add(client);
    this.clients.set(executionId, set);
    res.on('close', () => {
      set.delete(client);
      if (set.size === 0) this.clients.delete(executionId);
    });

    const [current, agents] = await Promise.all([
      this.executions.findOneBy({ id: executionId }),
      this.agentExecutions.find({
        where: { execution_id: executionId },
        order: { id: 'ASC' },
      }),
    ]);
    this.write(res, {
      type: 'snapshot',
      status: 'connected',
      execution: { ...(current ?? execution), agents },
    });
    for (const event of client.pending ?? []) this.write(res, event);
    client.pending = null;
  }

  private forward(event: ExecutionStreamEvent) {
    const set = this.clients.get(event.executionId);
    if (!set?.size) return;
    this.logger.debug(
      `Forwarding ${event.type} event for execution ${event.executionId} to ${set.size} client(s)`,
    );
    for (const client of set) {
      if (client.pending) client.pending.push(event);
      else this.write(client.res, event);
    }
  }

  private write(res: Response, payload: unknown) {
    res.write(`data: ${JSON.stringify(payload)}\n\n`);
  }
}

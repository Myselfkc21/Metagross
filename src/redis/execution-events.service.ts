import { Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import Redis from 'ioredis';
import { Subject } from 'rxjs';
import { AgentStatus, ExecutionStatus } from '../common/status';
import {
  EXECUTION_EVENTS_CHANNEL,
  REDIS_CLIENT,
  REDIS_SUBSCRIBER,
} from './redis.constants';

/** An agent changed status. `output` is set when it completed or failed. */
export interface AgentEvent {
  type: 'agent';
  executionId: number;
  agentId: string;
  status: AgentStatus;
  output?: string;
  /** Set when an agent completes. */
  usage?: {
    model: string;
    promptTokens: number;
    completionTokens: number;
    costUsd: number | null;
  };
}

/** The execution as a whole changed status. */
export interface ExecutionEvent {
  type: 'execution';
  executionId: number;
  status: ExecutionStatus;
  error?: string;
}

export type ExecutionStreamEvent = AgentEvent | ExecutionEvent;

/**
 * Publishes execution events through Redis pub/sub, so a client streaming
 * from one app instance sees events produced by workers on any instance.
 */
@Injectable()
export class ExecutionEventsService implements OnModuleInit {
  private readonly logger = new Logger(ExecutionEventsService.name);
  readonly events$ = new Subject<ExecutionStreamEvent>();

  constructor(
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    @Inject(REDIS_SUBSCRIBER) private readonly subscriber: Redis,
  ) {}

  async onModuleInit() {
    this.subscriber.on('message', (channel: string, message: string) => {
      if (channel !== EXECUTION_EVENTS_CHANNEL) return;
      try {
        this.events$.next(JSON.parse(message) as ExecutionStreamEvent);
      } catch {
        this.logger.warn(`Dropped malformed event: ${message}`);
      }
    });
    await this.subscriber.subscribe(EXECUTION_EVENTS_CHANNEL);
  }

  async publish(event: ExecutionStreamEvent): Promise<void> {
    await this.redis.publish(EXECUTION_EVENTS_CHANNEL, JSON.stringify(event));
  }
}

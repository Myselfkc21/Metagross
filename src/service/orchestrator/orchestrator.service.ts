import { InjectQueue } from '@nestjs/bullmq';
import { ConflictException, Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Queue } from 'bullmq';
import Redis from 'ioredis';
import { In, Repository } from 'typeorm';
import {
  ACTIVE_EXECUTION_STATUSES,
  AgentStatus,
  ExecutionStatus,
} from '../../common/status';
import type { AppConfig } from '../../config/configuration';
import { AgentExecution } from '../../database/entities/agent-execution.entity';
import { Execution } from '../../database/entities/execution.entity';
import {
  isApprovalNode,
  nodeLabel,
  type WorkflowGraph,
  type WorkflowNode,
} from '../../modules/workflow/dto/workflow-graph.dto';
import { ExecutionEventsService } from '../../redis/execution-events.service';
import {
  AGENT_QUEUE,
  EXECUTE_AGENT_JOB,
  REDIS_CLIENT,
  executionKeys,
} from '../../redis/redis.constants';
import type { AgentResult } from '../agent/agent.service';
import { estimateCost, type TokenUsage } from '../agent/pricing';
import { DagService, DependencyMap } from '../dag/dag.service';

/** Payload of one agent job on the queue. */
export interface AgentJobData {
  executionId: number;
  agentId: string;
  agent: WorkflowNode;
  /** The execution's original input. */
  input: string;
  /** Outputs of the agent's dependencies, if any. */
  upstreamContext?: string;
}

interface ExecutionContext {
  dependencyMap: DependencyMap;
  graph: WorkflowGraph;
  input: string;
  /** Approval steps pass straight through (Autopilot trial runs). */
  autoApprove?: boolean;
}

/**
 * Drives an execution through its DAG.
 *
 * State lives in Redis so that any worker on any instance can advance the
 * execution, and the outcome is persisted to MySQL:
 *
 *  1. `start` enqueues every root node.
 *  2. When an agent finishes, `onAgentCompleted` records its output and
 *     enqueues each dependent whose dependencies are all complete.
 *  3. An approval node is not queued: it pauses in `awaiting_approval`
 *     until `resolveApproval` is called, then behaves like a completed agent
 *     (approve) or cancels the execution (reject).
 *  4. When every node has completed, the execution is marked completed.
 *     If any agent fails, or the execution is cancelled, nothing new is
 *     scheduled and nodes that never ran are marked skipped.
 */
@Injectable()
export class OrchestratorService {
  private readonly logger = new Logger(OrchestratorService.name);
  private readonly stateTtl: number;

  constructor(
    private readonly dagService: DagService,
    private readonly events: ExecutionEventsService,
    @InjectQueue(AGENT_QUEUE) private readonly queue: Queue<AgentJobData>,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    @InjectRepository(Execution)
    private readonly executions: Repository<Execution>,
    @InjectRepository(AgentExecution)
    private readonly agentExecutions: Repository<AgentExecution>,
    config: ConfigService<AppConfig, true>,
  ) {
    this.stateTtl = config.get('agent.executionStateTtlSeconds', {
      infer: true,
    });
  }

  /** Starts a persisted execution. The graph must already be validated. */
  async start(
    execution: Execution,
    graph: WorkflowGraph,
    { autoApprove = false } = {},
  ): Promise<void> {
    const dependencyMap = this.dagService.buildDependencyMap(
      graph.nodes,
      graph.edges,
    );
    const context: ExecutionContext = {
      dependencyMap,
      graph,
      input: execution.input,
      autoApprove,
    };
    await this.redis.set(
      executionKeys(execution.id).context,
      JSON.stringify(context),
      'EX',
      this.stateTtl,
    );

    await this.setActiveStatus(execution.id, ExecutionStatus.Running);

    for (const agentId of this.dagService.getRootAgents(dependencyMap)) {
      await this.enqueue(execution.id, agentId, context);
    }
  }

  /** Called by the worker right before it calls the model. */
  async onAgentStarted(executionId: number, agentId: string): Promise<void> {
    await this.agentExecutions.update(
      { execution_id: executionId, agent_id: agentId },
      { status: AgentStatus.Running, start_time: new Date() },
    );
    await this.events.publish({
      type: 'agent',
      executionId,
      agentId,
      status: AgentStatus.Running,
    });
  }

  async onAgentCompleted(
    executionId: number,
    agentId: string,
    { output, model, usage }: AgentResult,
  ): Promise<void> {
    const cost = estimateCost(model, usage);
    await this.agentExecutions.update(
      { execution_id: executionId, agent_id: agentId },
      {
        status: AgentStatus.Completed,
        output,
        end_time: new Date(),
        model,
        prompt_tokens: usage.promptTokens,
        completion_tokens: usage.completionTokens,
        cost_usd: cost,
      },
    );
    await this.addUsage(executionId, usage, cost);
    await this.events.publish({
      type: 'agent',
      executionId,
      agentId,
      status: AgentStatus.Completed,
      output,
      usage: { ...usage, costUsd: cost, model },
    });
    await this.advance(executionId, agentId, output);
  }

  /**
   * Records a decision on an approval step.
   *
   * Approving passes the reviewed content (plus the reviewer's comment, if any)
   * downstream. Rejecting cancels the execution.
   *
   * @throws ConflictException if the step is not waiting for a decision
   */
  async resolveApproval(
    executionId: number,
    agentId: string,
    approved: boolean,
    comment?: string,
  ): Promise<void> {
    const step = await this.agentExecutions.findOneBy({
      execution_id: executionId,
      agent_id: agentId,
    });
    if (step?.status !== AgentStatus.AwaitingApproval) {
      throw new ConflictException(
        `Step "${agentId}" is not waiting for approval`,
      );
    }

    const note = comment?.trim();
    const status = approved ? AgentStatus.Completed : AgentStatus.Rejected;
    const output = [step.output ?? '', note ? `**Reviewer note:** ${note}` : '']
      .filter(Boolean)
      .join('\n\n');

    // Guarded so two simultaneous decisions can't both apply.
    const result = await this.agentExecutions.update(
      { id: step.id, status: AgentStatus.AwaitingApproval },
      { status, output, end_time: new Date() },
    );
    if (!result.affected) {
      throw new ConflictException(`Step "${agentId}" was already decided`);
    }
    await this.events.publish({
      type: 'agent',
      executionId,
      agentId,
      status,
      output,
    });

    if (!approved) {
      await this.finish(
        executionId,
        ExecutionStatus.Cancelled,
        `Rejected at approval step "${agentId}"${note ? `: ${note}` : ''}`,
      );
      return;
    }

    const stillWaiting = await this.agentExecutions.countBy({
      execution_id: executionId,
      status: AgentStatus.AwaitingApproval,
    });
    if (stillWaiting === 0) {
      await this.setActiveStatus(executionId, ExecutionStatus.Running);
    }
    await this.advance(executionId, agentId, output);
  }

  /** Cancels an active execution. Agents already running finish on their own. */
  async cancel(executionId: number): Promise<void> {
    const changed = await this.finish(
      executionId,
      ExecutionStatus.Cancelled,
      'Cancelled by user',
    );
    if (!changed) {
      throw new ConflictException(
        `Execution ${executionId} has already finished`,
      );
    }
  }

  /** Adds a step's usage to the execution's running totals, atomically. */
  private async addUsage(
    executionId: number,
    usage: TokenUsage,
    cost: number | null,
  ): Promise<void> {
    await this.executions
      .createQueryBuilder()
      .update()
      .set({
        prompt_tokens: () => 'prompt_tokens + :prompt',
        completion_tokens: () => 'completion_tokens + :completion',
        ...(cost === null
          ? {}
          : { cost_usd: () => 'COALESCE(cost_usd, 0) + :cost' }),
      })
      .where('id = :id', { id: executionId })
      .setParameters({
        prompt: usage.promptTokens,
        completion: usage.completionTokens,
        cost,
      })
      .execute();
  }

  /** Whether the execution can still make progress. */
  async isActive(executionId: number): Promise<boolean> {
    const execution = await this.executions.findOne({
      where: { id: executionId },
      select: { id: true, status: true },
    });
    return !!execution && ACTIVE_EXECUTION_STATUSES.includes(execution.status);
  }

  /** Marks `agentId` complete and schedules whatever became ready. */
  private async advance(
    executionId: number,
    agentId: string,
    output: string,
  ): Promise<void> {
    const keys = executionKeys(executionId);
    await this.redis.set(keys.output(agentId), output, 'EX', this.stateTtl);

    // Another agent may have failed, or a user cancelled, in the meantime.
    if (!(await this.isActive(executionId))) return;

    const context = await this.loadContext(executionId);
    if (!context) {
      await this.finish(
        executionId,
        ExecutionStatus.Failed,
        'Execution state expired before the workflow finished',
      );
      return;
    }

    await this.redis
      .multi()
      .sadd(keys.completed, agentId)
      .expire(keys.completed, this.stateTtl)
      .exec();

    for (const dependentId of this.dagService.getDependents(
      context.dependencyMap,
      agentId,
    )) {
      const dependencies = context.dependencyMap[dependentId];
      const done = await Promise.all(
        dependencies.map((id) => this.redis.sismember(keys.completed, id)),
      );
      if (done.every((flag) => flag === 1)) {
        await this.enqueue(executionId, dependentId, context);
      }
    }

    const completedCount = await this.redis.scard(keys.completed);
    if (completedCount === context.graph.nodes.length) {
      await this.finish(executionId, ExecutionStatus.Completed);
    }
  }

  /**
   * Marks an agent as failed and stops the execution. Agents that are already
   * running finish, but nothing new is enqueued.
   */
  async onAgentFailed(
    executionId: number,
    agentId: string,
    message: string,
  ): Promise<void> {
    await this.agentExecutions.update(
      { execution_id: executionId, agent_id: agentId },
      { status: AgentStatus.Failed, output: message, end_time: new Date() },
    );
    await this.events.publish({
      type: 'agent',
      executionId,
      agentId,
      status: AgentStatus.Failed,
      output: message,
    });
    await this.finish(
      executionId,
      ExecutionStatus.Failed,
      `Step "${agentId}" failed: ${message}`,
    );
  }

  /**
   * Enqueues an agent exactly once per execution. When two parents of the same
   * node finish at the same moment, both see all dependencies complete; the
   * atomic SADD makes sure only one of them enqueues the node.
   */
  private async enqueue(
    executionId: number,
    agentId: string,
    context: ExecutionContext,
  ): Promise<void> {
    const keys = executionKeys(executionId);
    const [[, added]] = (await this.redis
      .multi()
      .sadd(keys.enqueued, agentId)
      .expire(keys.enqueued, this.stateTtl)
      .exec()) as [[Error | null, number], unknown];
    if (added !== 1) return;

    const agent = context.graph.nodes.find((node) => node.id === agentId)!;
    const dependencies = context.dependencyMap[agentId];
    const upstreamContext = dependencies.length
      ? await this.buildUpstreamContext(executionId, dependencies, context)
      : undefined;

    if (isApprovalNode(agent)) {
      const content = upstreamContext ?? context.input;
      if (context.autoApprove) {
        await this.passThrough(executionId, agentId, content);
      } else {
        await this.awaitApproval(executionId, agentId, content);
      }
      return;
    }

    await this.queue.add(
      EXECUTE_AGENT_JOB,
      { executionId, agentId, agent, input: context.input, upstreamContext },
      {
        removeOnComplete: { age: 60 * 60, count: 1000 },
        removeOnFail: { age: 60 * 60 * 24 },
      },
    );
  }

  /** Completes an approval step without a person (sandboxed trial runs). */
  private async passThrough(
    executionId: number,
    agentId: string,
    content: string,
  ): Promise<void> {
    const now = new Date();
    await this.agentExecutions.update(
      { execution_id: executionId, agent_id: agentId },
      {
        status: AgentStatus.Completed,
        output: content,
        start_time: now,
        end_time: now,
      },
    );
    await this.events.publish({
      type: 'agent',
      executionId,
      agentId,
      status: AgentStatus.Completed,
      output: content,
    });
    await this.advance(executionId, agentId, content);
  }

  /** Pauses at an approval step, showing the reviewer what would flow on. */
  private async awaitApproval(
    executionId: number,
    agentId: string,
    content: string,
  ): Promise<void> {
    await this.agentExecutions.update(
      { execution_id: executionId, agent_id: agentId },
      {
        status: AgentStatus.AwaitingApproval,
        output: content,
        start_time: new Date(),
      },
    );
    await this.events.publish({
      type: 'agent',
      executionId,
      agentId,
      status: AgentStatus.AwaitingApproval,
      output: content,
    });
    await this.setActiveStatus(executionId, ExecutionStatus.AwaitingApproval);
  }

  private async buildUpstreamContext(
    executionId: number,
    dependencies: string[],
    context: ExecutionContext,
  ): Promise<string> {
    const keys = executionKeys(executionId);
    const outputs = await this.redis.mget(
      dependencies.map((id) => keys.output(id)),
    );
    const labels = new Map(
      context.graph.nodes.map((node) => [node.id, nodeLabel(node)]),
    );
    // A single upstream output is passed through as-is; several are headed.
    if (dependencies.length === 1) return outputs[0] ?? '';
    return dependencies
      .map((id, i) => `### ${labels.get(id) ?? id}\n\n${outputs[i] ?? ''}`)
      .join('\n\n');
  }

  /** Switches between running and awaiting_approval while still active. */
  private async setActiveStatus(
    executionId: number,
    status: ExecutionStatus.Running | ExecutionStatus.AwaitingApproval,
  ): Promise<void> {
    const result = await this.executions.update(
      { id: executionId, status: In(ACTIVE_EXECUTION_STATUSES) },
      { status },
    );
    if (result.affected) {
      await this.events.publish({ type: 'execution', executionId, status });
    }
  }

  /**
   * Moves an active execution into a terminal status. Guarded on the current
   * status, so concurrent callers produce exactly one transition and one event.
   *
   * @returns whether this call made the transition
   */
  private async finish(
    executionId: number,
    status: ExecutionStatus,
    error?: string,
  ): Promise<boolean> {
    const result = await this.executions.update(
      { id: executionId, status: In(ACTIVE_EXECUTION_STATUSES) },
      { status, error: error ?? null, end_time: new Date() },
    );
    if (!result.affected) return false;

    if (error) this.logger.warn(`Execution ${executionId} ${status}: ${error}`);
    else this.logger.log(`Execution ${executionId} ${status}`);

    // Nodes that never got to run will not run now.
    await this.agentExecutions.update(
      {
        execution_id: executionId,
        status: In([AgentStatus.Queued, AgentStatus.AwaitingApproval]),
      },
      { status: AgentStatus.Skipped },
    );

    await this.events.publish({
      type: 'execution',
      executionId,
      status,
      error,
    });

    const keys = executionKeys(executionId);
    await this.redis.del(keys.context, keys.enqueued, keys.completed);
    return true;
  }

  private async loadContext(
    executionId: number,
  ): Promise<ExecutionContext | null> {
    const raw = await this.redis.get(executionKeys(executionId).context);
    return raw ? (JSON.parse(raw) as ExecutionContext) : null;
  }
}

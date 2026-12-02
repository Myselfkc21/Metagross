import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { paginate, toSkipTake } from '../../common/pagination';
import { AgentStatus, ExecutionStatus } from '../../common/status';
import { AgentExecution } from '../../database/entities/agent-execution.entity';
import { Execution } from '../../database/entities/execution.entity';
import { AgentService } from '../../service/agent/agent.service';
import { DagService } from '../../service/dag/dag.service';
import { OrchestratorService } from '../../service/orchestrator/orchestrator.service';
import type { AuthUser } from '../auth/auth.decorators';
import { QuotaService } from '../auth/quota.service';
import {
  isApprovalNode,
  type WorkflowGraph,
} from '../workflow/dto/workflow-graph.dto';
import { WorkflowService } from '../workflow/workflow.service';
import { ApprovalDecisionDto } from './dto/approval-decision.dto';
import { CreateExecutionDto } from './dto/create-execution.dto';
import { ExecutionQueryDto } from './dto/execution-query.dto';
import { FeedbackDto } from './dto/feedback.dto';

export type ExecutionWithAgents = Execution & { agents: AgentExecution[] };

@Injectable()
export class ExecutionService {
  private readonly knownTools: Set<string>;

  constructor(
    @InjectRepository(Execution)
    private readonly executions: Repository<Execution>,
    @InjectRepository(AgentExecution)
    private readonly agentExecutions: Repository<AgentExecution>,
    private readonly dataSource: DataSource,
    private readonly workflowService: WorkflowService,
    private readonly dagService: DagService,
    private readonly orchestrator: OrchestratorService,
    private readonly quota: QuotaService,
    agentService: AgentService,
  ) {
    this.knownTools = new Set(
      agentService.availableTools.map((tool) => tool.function.name),
    );
  }

  async create(
    user: AuthUser,
    { workflowId, input }: CreateExecutionDto,
  ): Promise<Execution> {
    const workflow = await this.workflowService.findOne(user.id, workflowId);
    return this.launch(user, workflowId, workflow.graph, input);
  }

  /**
   * Validates a graph, then persists and starts a run of it. Used for normal
   * runs and for Autopilot's sandboxed trial runs of a proposed graph.
   */
  async launch(
    user: AuthUser,
    workflowId: number,
    graph: WorkflowGraph,
    input: string,
    { trialOf }: { trialOf?: number } = {},
  ): Promise<Execution> {
    const errors = this.dagService.validateExecutable(graph, this.knownTools);
    if (errors.length > 0) {
      throw new BadRequestException({ message: errors });
    }
    await this.quota.consume(user);

    // Persist the execution and one row per agent atomically, so a half-created
    // execution never shows up in the history.
    const execution = await this.dataSource.transaction(async (manager) => {
      const saved = await manager.save(
        manager.create(Execution, {
          workflow_id: workflowId,
          user_id: user.id,
          kind: trialOf ? 'trial' : 'run',
          improvement_id: trialOf ?? null,
          input,
          graph,
          status: ExecutionStatus.Pending,
          start_time: new Date(),
        }),
      );
      await manager.save(
        graph.nodes.map((node) =>
          manager.create(AgentExecution, {
            execution_id: saved.id,
            agent_id: node.id,
            kind: isApprovalNode(node) ? 'approval' : 'agent',
            status: AgentStatus.Queued,
          }),
        ),
      );
      return saved;
    });

    try {
      await this.orchestrator.start(execution, graph, {
        autoApprove: !!trialOf,
      });
    } catch (error) {
      await this.quota.refund(user);
      await this.executions.update(execution.id, {
        status: ExecutionStatus.Failed,
        end_time: new Date(),
      });
      throw error;
    }
    return { ...execution, status: ExecutionStatus.Running };
  }

  /** An execution owned by `userId`; anyone else's is reported as not found. */
  async findOne(userId: number, id: number): Promise<ExecutionWithAgents> {
    const execution = await this.executions.findOne({
      where: { id, user_id: userId },
      relations: { workflow: true },
    });
    if (!execution) throw new NotFoundException(`Execution ${id} not found`);

    const agents = await this.agentExecutions.find({
      where: { execution_id: id },
      order: { id: 'ASC' },
    });
    return { ...execution, agents };
  }

  async findAll(userId: number, query: ExecutionQueryDto) {
    const [items, total] = await this.executions.findAndCount({
      where: {
        user_id: userId,
        // Autopilot trial runs are shown on their improvement, not here.
        kind: 'run',
        ...(query.workflowId ? { workflow_id: query.workflowId } : {}),
        ...(query.status ? { status: query.status } : {}),
      },
      // The list doesn't need each workflow's full graph.
      relations: { workflow: true },
      select: {
        workflow: { id: true, name: true },
      },
      ...toSkipTake(query),
      order: { id: 'DESC' },
    });
    return paginate(items, total, query);
  }

  async decide(
    userId: number,
    id: number,
    agentId: string,
    { decision, comment }: ApprovalDecisionDto,
  ): Promise<ExecutionWithAgents> {
    await this.ensureOwned(userId, id);
    await this.orchestrator.resolveApproval(
      id,
      agentId,
      decision === 'approve',
      comment,
    );
    return this.findOne(userId, id);
  }

  /** Records the user's verdict on a run's result. */
  async rate(
    userId: number,
    id: number,
    { rating, comment }: FeedbackDto,
  ): Promise<ExecutionWithAgents> {
    await this.ensureOwned(userId, id);
    await this.executions.update(id, {
      rating,
      feedback: comment?.trim() || null,
    });
    return this.findOne(userId, id);
  }

  async cancel(userId: number, id: number): Promise<ExecutionWithAgents> {
    await this.ensureOwned(userId, id);
    await this.orchestrator.cancel(id);
    return this.findOne(userId, id);
  }

  private async ensureOwned(userId: number, id: number): Promise<void> {
    if (!(await this.executions.existsBy({ id, user_id: userId }))) {
      throw new NotFoundException(`Execution ${id} not found`);
    }
  }
}

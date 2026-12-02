import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Subscription } from 'rxjs';
import { In, MoreThan, Repository } from 'typeorm';
import {
  ACTIVE_EXECUTION_STATUSES,
  ExecutionStatus,
} from '../../common/status';
import { AgentExecution } from '../../database/entities/agent-execution.entity';
import { Execution } from '../../database/entities/execution.entity';
import {
  CaseResult,
  Improvement,
  ImprovementCase,
  ImprovementStatus,
  PromptChange,
} from '../../database/entities/improvement.entity';
import { ExecutionEventsService } from '../../redis/execution-events.service';
import { AutopilotAiService } from '../../service/autopilot/autopilot-ai.service';
import {
  applyChanges,
  describeRun,
  describeWorkflow,
  finalOutput,
  toVerdict,
} from '../../service/autopilot/autopilot.logic';
import type { AuthUser } from '../auth/auth.decorators';
import { QuotaService } from '../auth/quota.service';
import { ExecutionService } from '../execution/execution.service';
import {
  isApprovalNode,
  nodeLabel,
  type WorkflowGraph,
} from '../workflow/dto/workflow-graph.dto';
import { WorkflowService } from '../workflow/workflow.service';
import { CreateImprovementDto } from './dto/create-improvement.dto';

const MAX_CASES = 3;
const LOOKBACK_DAYS = 30;

/**
 * Autopilot: turns human feedback into a tested fix.
 *
 *  diagnosing → the model reads the failing runs and rewrites the
 *               responsible step's instructions
 *  testing    → each failing input is replayed against the proposed graph
 *               as a sandboxed trial run (approval steps pass through)
 *  judging    → an impartial model compares original and new outputs
 *  ready      → the user applies (or dismisses) the change; applied changes
 *               can be reverted
 */
@Injectable()
export class AutopilotService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AutopilotService.name);
  private subscription?: Subscription;

  constructor(
    @InjectRepository(Improvement)
    private readonly improvements: Repository<Improvement>,
    @InjectRepository(Execution)
    private readonly executions: Repository<Execution>,
    @InjectRepository(AgentExecution)
    private readonly steps: Repository<AgentExecution>,
    private readonly workflows: WorkflowService,
    private readonly executionService: ExecutionService,
    private readonly ai: AutopilotAiService,
    private readonly quota: QuotaService,
    private readonly events: ExecutionEventsService,
  ) {}

  /** Judges an improvement as soon as its last trial run finishes. */
  onModuleInit() {
    this.subscription = this.events.events$.subscribe((event) => {
      if (
        event.type === 'execution' &&
        !ACTIVE_EXECUTION_STATUSES.includes(event.status)
      ) {
        void this.onExecutionFinished(event.executionId);
      }
    });
  }

  onModuleDestroy() {
    this.subscription?.unsubscribe();
  }

  // ---- API ------------------------------------------------------------------

  async create(
    user: AuthUser,
    dto: CreateImprovementDto,
  ): Promise<Improvement> {
    const workflow = await this.workflows.findOne(user.id, dto.workflowId);
    const runs = await this.pickRuns(user.id, dto);
    const cases: ImprovementCase[] = runs
      .map((run) => ({
        executionId: run.id,
        input: run.input,
        feedback: feedbackFor(run, dto.note),
      }))
      .filter((c) => c.feedback);
    if (!cases.length) {
      throw new BadRequestException(
        'Tell Autopilot what was wrong: rate a run with a thumbs down and a comment, or add a note.',
      );
    }

    // Diagnosis uses the model once; each trial run uses quota as a normal run.
    await this.quota.consume(user);
    const improvement = await this.improvements.save(
      this.improvements.create({
        user_id: user.id,
        workflow_id: workflow.id,
        status: ImprovementStatus.Diagnosing,
        base_graph: workflow.graph,
        cases,
      }),
    );

    void this.diagnoseAndTest(user, improvement.id).catch(async (error) => {
      this.logger.error(`Improvement ${improvement.id} failed`, error);
      await this.fail(
        improvement.id,
        'Autopilot hit an unexpected error. Try again.',
      );
    });
    return improvement;
  }

  async list(userId: number, workflowId?: number) {
    return this.improvements.find({
      where: {
        user_id: userId,
        ...(workflowId ? { workflow_id: workflowId } : {}),
      },
      relations: { workflow: true },
      select: { workflow: { id: true, name: true } },
      order: { id: 'DESC' },
      take: 50,
    });
  }

  async findOne(userId: number, id: number) {
    const improvement = await this.improvements.findOne({
      where: { id, user_id: userId },
      relations: { workflow: true },
      select: { workflow: { id: true, name: true } },
    });
    if (!improvement)
      throw new NotFoundException(`Improvement ${id} not found`);
    // Safety net: judge now if a "trial finished" event was missed (e.g. restart).
    if (improvement.status === ImprovementStatus.Testing) {
      await this.judgeIfTrialsDone(improvement.id);
      return this.improvements.findOneOrFail({
        where: { id },
        relations: { workflow: true },
        select: { workflow: { id: true, name: true } },
      });
    }
    return improvement;
  }

  /** Writes the proposed instructions into the workflow. */
  async apply(userId: number, id: number): Promise<Improvement> {
    const improvement = await this.findOne(userId, id);
    if (improvement.status !== ImprovementStatus.Ready) {
      throw new ConflictException('Only a tested improvement can be applied');
    }
    await this.patchWorkflow(userId, improvement, 'after');
    await this.improvements.update(id, {
      status: ImprovementStatus.Applied,
      applied_at: new Date(),
    });
    // Other pending suggestions were tested against the old instructions, so
    // they no longer apply cleanly.
    await this.improvements.update(
      {
        workflow_id: improvement.workflow_id,
        status: ImprovementStatus.Ready,
      },
      {
        status: ImprovementStatus.Dismissed,
        error: `Superseded by improvement #${id}`,
      },
    );
    return this.findOne(userId, id);
  }

  /** Restores the instructions the workflow had before the change. */
  async revert(userId: number, id: number): Promise<Improvement> {
    const improvement = await this.findOne(userId, id);
    if (improvement.status !== ImprovementStatus.Applied) {
      throw new ConflictException(
        'Only an applied improvement can be reverted',
      );
    }
    await this.patchWorkflow(userId, improvement, 'before');
    await this.improvements.update(id, {
      status: ImprovementStatus.Ready,
      applied_at: null,
    });
    return this.findOne(userId, id);
  }

  async dismiss(userId: number, id: number): Promise<Improvement> {
    const improvement = await this.findOne(userId, id);
    if (
      ![ImprovementStatus.Ready, ImprovementStatus.Failed].includes(
        improvement.status,
      )
    ) {
      throw new ConflictException('This improvement can’t be dismissed now');
    }
    await this.improvements.update(id, { status: ImprovementStatus.Dismissed });
    return this.findOne(userId, id);
  }

  // ---- pipeline -------------------------------------------------------------

  private async diagnoseAndTest(user: AuthUser, id: number): Promise<void> {
    const improvement = await this.improvements.findOneByOrFail({ id });
    const base = improvement.base_graph;

    const traces = await Promise.all(
      improvement.cases.map(async (c) => {
        const run = await this.executions.findOneByOrFail({
          id: c.executionId,
        });
        const steps = await this.steps.findBy({ execution_id: c.executionId });
        return describeRun(run.graph ?? base, c.input, c.feedback, steps);
      }),
    );

    const diagnosis = await this.ai.diagnose(describeWorkflow(base), traces);

    const nodes = new Map(base.nodes.map((n) => [n.id, n]));
    const changes: PromptChange[] = diagnosis.changes
      .filter((c) => {
        const node = nodes.get(c.nodeId);
        return (
          node &&
          !isApprovalNode(node) &&
          c.newPrompt.trim() &&
          c.newPrompt.trim() !== (node.prompt ?? '').trim()
        );
      })
      .slice(0, 2)
      .map((c) => ({
        nodeId: c.nodeId,
        label: nodeLabel(nodes.get(c.nodeId)!),
        before: nodes.get(c.nodeId)!.prompt ?? '',
        after: c.newPrompt.trim(),
        rationale: c.rationale,
      }));

    if (!changes.length) {
      await this.improvements.update(id, {
        root_cause: diagnosis.rootCause,
        summary: diagnosis.summary,
      });
      await this.fail(
        id,
        'Autopilot couldn’t find a change to the instructions that addresses this feedback.',
      );
      return;
    }

    const proposed = applyChanges(base, changes);
    // save() rather than update(): update's types reject nested JSON columns.
    await this.improvements.save({
      id,
      status: ImprovementStatus.Testing,
      root_cause: diagnosis.rootCause,
      summary: diagnosis.summary,
      changes,
      proposed_graph: proposed,
    });

    // Replay every failing input against the proposed graph.
    const results: CaseResult[] = [];
    for (const c of improvement.cases) {
      const baseline = await this.executions.findOneByOrFail({
        id: c.executionId,
      });
      try {
        const trial = await this.executionService.launch(
          user,
          improvement.workflow_id,
          proposed,
          c.input,
          { trialOf: id },
        );
        results.push({
          executionId: c.executionId,
          trialExecutionId: trial.id,
          costBefore: baseline.cost_usd,
        });
      } catch (error) {
        this.logger.warn(
          `Trial for improvement ${id} not started: ${String(error)}`,
        );
        results.push({
          executionId: c.executionId,
          trialExecutionId: 0,
          verdict: 'error',
          reasoning:
            error instanceof Error
              ? error.message
              : 'The trial run could not start.',
          costBefore: baseline.cost_usd,
        });
      }
    }
    await this.improvements.update(id, { results });
    // Trials may all have failed to start, or finished already.
    await this.judgeIfTrialsDone(id);
  }

  private async onExecutionFinished(executionId: number): Promise<void> {
    const execution = await this.executions.findOne({
      where: { id: executionId, kind: 'trial' },
      select: { id: true, improvement_id: true },
    });
    if (execution?.improvement_id) {
      await this.judgeIfTrialsDone(execution.improvement_id).catch((error) =>
        this.logger.error(
          `Judging improvement ${execution.improvement_id} failed`,
          error,
        ),
      );
    }
  }

  private async judgeIfTrialsDone(id: number): Promise<void> {
    const improvement = await this.improvements.findOneBy({ id });
    if (
      improvement?.status !== ImprovementStatus.Testing ||
      !improvement.results
    ) {
      return;
    }
    const trialIds = improvement.results
      .map((r) => r.trialExecutionId)
      .filter(Boolean);
    const stillRunning = await this.executions.countBy({
      id: In(trialIds.length ? trialIds : [0]),
      status: In(ACTIVE_EXECUTION_STATUSES),
    });
    if (stillRunning > 0) return;

    // Only one caller (event or poll, on any instance) gets to judge.
    const claimed = await this.improvements.update(
      { id, status: ImprovementStatus.Testing },
      { status: ImprovementStatus.Judging },
    );
    if (!claimed.affected) return;

    try {
      const results = await Promise.all(
        improvement.results.map((result, i) =>
          this.judgeCase(improvement, improvement.cases[i], result),
        ),
      );
      await this.improvements.update(id, {
        status: ImprovementStatus.Ready,
        results,
      });
    } catch (error) {
      this.logger.error(`Judging improvement ${id} failed`, error);
      await this.fail(id, 'Autopilot couldn’t compare the results. Try again.');
    }
  }

  private async judgeCase(
    improvement: Improvement,
    c: ImprovementCase,
    result: CaseResult,
  ): Promise<CaseResult> {
    if (result.verdict === 'error' || !result.trialExecutionId) return result;

    const [baseline, trial] = await Promise.all([
      this.executions.findOneByOrFail({ id: result.executionId }),
      this.executions.findOneByOrFail({ id: result.trialExecutionId }),
    ]);
    if (trial.status !== ExecutionStatus.Completed) {
      return {
        ...result,
        verdict: 'error',
        reasoning: trial.error ?? 'The trial run did not complete.',
        costAfter: trial.cost_usd,
      };
    }

    const [baselineSteps, trialSteps] = await Promise.all([
      this.steps.findBy({ execution_id: baseline.id }),
      this.steps.findBy({ execution_id: trial.id }),
    ]);
    const before = finalOutput(
      baseline.graph ?? improvement.base_graph,
      baselineSteps,
    );
    const after = finalOutput(
      improvement.proposed_graph ?? improvement.base_graph,
      trialSteps,
    );
    const judgement = await this.ai.judge(c.input, c.feedback, before, after);

    return {
      ...result,
      verdict: toVerdict(judgement.scoreBefore, judgement.scoreAfter),
      scoreBefore: judgement.scoreBefore,
      scoreAfter: judgement.scoreAfter,
      reasoning: judgement.reasoning,
      costAfter: trial.cost_usd,
    };
  }

  // ---- helpers --------------------------------------------------------------

  /** Chooses the runs to learn from. */
  private async pickRuns(userId: number, dto: CreateImprovementDto) {
    const base = {
      user_id: userId,
      workflow_id: dto.workflowId,
      kind: 'run' as const,
    };
    if (dto.executionIds?.length) {
      const runs = await this.executions.findBy({
        ...base,
        id: In(dto.executionIds),
      });
      if (runs.length !== new Set(dto.executionIds).size) {
        throw new NotFoundException('One or more runs were not found');
      }
      if (runs.some((r) => ACTIVE_EXECUTION_STATUSES.includes(r.status))) {
        throw new BadRequestException('Wait for the run to finish first');
      }
      return runs;
    }
    // Otherwise: recent runs someone rated down or rejected.
    const since = new Date(Date.now() - LOOKBACK_DAYS * 86_400_000);
    const recent = await this.executions.find({
      where: [
        { ...base, rating: -1, start_time: MoreThan(since) },
        {
          ...base,
          status: ExecutionStatus.Cancelled,
          start_time: MoreThan(since),
        },
      ],
      order: { id: 'DESC' },
      take: MAX_CASES * 3,
    });
    return recent.filter((r) => feedbackFor(r)).slice(0, MAX_CASES);
  }

  private async patchWorkflow(
    userId: number,
    improvement: Improvement,
    side: 'before' | 'after',
  ): Promise<void> {
    const workflow = await this.workflows.findOne(
      userId,
      improvement.workflow_id,
    );
    const graph: WorkflowGraph = applyChanges(
      workflow.graph,
      (improvement.changes ?? []).map((c) => ({
        nodeId: c.nodeId,
        after: c[side],
      })),
    );
    await this.workflows.update(userId, workflow.id, { graph });
  }

  private async fail(id: number, error: string): Promise<void> {
    await this.improvements.update(id, {
      status: ImprovementStatus.Failed,
      error,
    });
  }
}

/**
 * What the person said was wrong with a run: their written feedback, or the
 * note they left when rejecting it at an approval step.
 */
export function feedbackFor(run: Execution, note?: string): string {
  const parts = [
    run.rating === -1 ? run.feedback?.trim() : null,
    run.error?.startsWith('Rejected at approval step') ? run.error : null,
    note?.trim(),
  ].filter(Boolean);
  return parts.join('\n');
}

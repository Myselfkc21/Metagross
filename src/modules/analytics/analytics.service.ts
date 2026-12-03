import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ExecutionStatus } from '../../common/status';
import { AgentExecution } from '../../database/entities/agent-execution.entity';
import { Execution } from '../../database/entities/execution.entity';
import { Workflow } from '../../database/entities/workflow.entity';

export interface Analytics {
  range: { from: string; to: string; days: number };
  totals: {
    workflows: number;
    runs: number;
    byStatus: Record<ExecutionStatus, number>;
    /** Completed / (completed + failed); null before any run finished. */
    successRate: number | null;
    avgDurationSeconds: number | null;
    promptTokens: number;
    completionTokens: number;
    costUsd: number;
    avgCostPerRunUsd: number | null;
  };
  /** One entry per UTC day in the range, including days with no runs. */
  daily: Array<{
    date: string;
    runs: number;
    completed: number;
    failed: number;
    costUsd: number;
    tokens: number;
  }>;
  /** Workflows with runs in the range, most expensive first. */
  byWorkflow: Array<{
    workflowId: number;
    name: string;
    runs: number;
    successRate: number | null;
    costUsd: number;
    avgCostUsd: number | null;
    avgDurationSeconds: number | null;
  }>;
  /** Model usage across agent steps, most expensive first. */
  byModel: Array<{
    model: string;
    steps: number;
    promptTokens: number;
    completionTokens: number;
    costUsd: number;
  }>;
  /** Human-in-the-loop activity. */
  approvals: {
    pending: number;
    approved: number;
    rejected: number;
    /** Approved / decided; null when nothing was decided. */
    approvalRate: number | null;
    /** How long runs waited for a decision, on average. */
    avgWaitSeconds: number | null;
  };
}

const num = (value: unknown) => Number(value ?? 0);
const ratio = (part: number, whole: number) => (whole ? part / whole : null);
const round = (value: number, places = 6) =>
  Math.round(value * 10 ** places) / 10 ** places;

/** Aggregates a user's runs over a recent window for the analytics page. */
@Injectable()
export class AnalyticsService {
  constructor(
    @InjectRepository(Workflow)
    private readonly workflows: Repository<Workflow>,
    @InjectRepository(Execution)
    private readonly executions: Repository<Execution>,
    @InjectRepository(AgentExecution)
    private readonly steps: Repository<AgentExecution>,
  ) {}

  async get(userId: number, days: number): Promise<Analytics> {
    const to = new Date();
    const from = new Date(
      Date.UTC(
        to.getUTCFullYear(),
        to.getUTCMonth(),
        to.getUTCDate() - (days - 1),
      ),
    );
    const inRange = (alias: string) =>
      `${alias}.user_id = :userId AND ${alias}.start_time >= :from`;
    const params = { userId, from };

    const [
      workflows,
      statusRows,
      totalsRow,
      dailyRows,
      workflowRows,
      modelRows,
      approvalRows,
    ] = await Promise.all([
      this.workflows.countBy({ user_id: userId }),

      this.executions
        .createQueryBuilder('e')
        .select('e.status', 'status')
        .addSelect('COUNT(*)', 'count')
        .where(inRange('e'), params)
        .groupBy('e.status')
        .getRawMany<{ status: ExecutionStatus; count: string }>(),

      this.executions
        .createQueryBuilder('e')
        .select('COALESCE(SUM(e.prompt_tokens), 0)', 'prompt')
        .addSelect('COALESCE(SUM(e.completion_tokens), 0)', 'completion')
        .addSelect('COALESCE(SUM(e.cost_usd), 0)', 'cost')
        .addSelect(
          `AVG(CASE WHEN e.status = 'completed' THEN TIMESTAMPDIFF(SECOND, e.start_time, e.end_time) END)`,
          'avgDuration',
        )
        .where(inRange('e'), params)
        .getRawOne<Record<string, string | null>>(),

      this.executions
        .createQueryBuilder('e')
        .select('DATE(e.start_time)', 'date')
        .addSelect('COUNT(*)', 'runs')
        .addSelect(`SUM(e.status = 'completed')`, 'completed')
        .addSelect(`SUM(e.status = 'failed')`, 'failed')
        .addSelect('COALESCE(SUM(e.cost_usd), 0)', 'cost')
        .addSelect('SUM(e.prompt_tokens + e.completion_tokens)', 'tokens')
        .where(inRange('e'), params)
        .groupBy('date')
        .getRawMany<Record<string, string | Date>>(),

      this.executions
        .createQueryBuilder('e')
        .innerJoin('e.workflow', 'w')
        .select('w.id', 'id')
        .addSelect('w.name', 'name')
        .addSelect('COUNT(*)', 'runs')
        .addSelect(`SUM(e.status = 'completed')`, 'completed')
        .addSelect(`SUM(e.status = 'failed')`, 'failed')
        .addSelect('COALESCE(SUM(e.cost_usd), 0)', 'cost')
        .addSelect(
          `AVG(CASE WHEN e.status = 'completed' THEN TIMESTAMPDIFF(SECOND, e.start_time, e.end_time) END)`,
          'avgDuration',
        )
        .where(inRange('e'), params)
        .groupBy('w.id')
        .addGroupBy('w.name')
        .orderBy('cost', 'DESC')
        .addOrderBy('runs', 'DESC')
        .limit(10)
        .getRawMany<Record<string, string | null>>(),

      this.steps
        .createQueryBuilder('a')
        .innerJoin('a.execution', 'e')
        .select('a.model', 'model')
        .addSelect('COUNT(*)', 'steps')
        .addSelect('SUM(a.prompt_tokens)', 'prompt')
        .addSelect('SUM(a.completion_tokens)', 'completion')
        .addSelect('COALESCE(SUM(a.cost_usd), 0)', 'cost')
        .where(inRange('e'), params)
        .andWhere('a.model IS NOT NULL')
        .groupBy('a.model')
        .orderBy('cost', 'DESC')
        .getRawMany<Record<string, string>>(),

      this.steps
        .createQueryBuilder('a')
        .innerJoin('a.execution', 'e')
        .select('a.status', 'status')
        .addSelect('COUNT(*)', 'count')
        .addSelect(
          'AVG(TIMESTAMPDIFF(SECOND, a.start_time, a.end_time))',
          'avgWait',
        )
        .where(inRange('e'), params)
        .andWhere(`a.kind = 'approval'`)
        .andWhere(`a.status IN ('awaiting_approval', 'completed', 'rejected')`)
        .groupBy('a.status')
        .getRawMany<{
          status: string;
          count: string;
          avgWait: string | null;
        }>(),
    ]);

    // Totals
    const byStatus = Object.fromEntries(
      Object.values(ExecutionStatus).map((s) => [s, 0]),
    ) as Record<ExecutionStatus, number>;
    for (const row of statusRows) {
      if (row.status in byStatus) byStatus[row.status] = num(row.count);
    }
    const runs = Object.values(byStatus).reduce((a, b) => a + b, 0);
    const cost = num(totalsRow?.cost);

    // Daily series with empty days filled in
    const byDate = new Map(dailyRows.map((row) => [toDateKey(row.date), row]));
    const daily = Array.from({ length: days }, (_, i) => {
      const date = new Date(from.getTime() + i * 86_400_000)
        .toISOString()
        .slice(0, 10);
      const row = byDate.get(date);
      return {
        date,
        runs: num(row?.runs),
        completed: num(row?.completed),
        failed: num(row?.failed),
        costUsd: round(num(row?.cost)),
        tokens: num(row?.tokens),
      };
    });

    // Approvals
    const approval = (status: string) =>
      approvalRows.find((row) => row.status === status);
    const approved = num(approval('completed')?.count);
    const rejected = num(approval('rejected')?.count);
    const decided = approved + rejected;
    const waitTotal =
      num(approval('completed')?.avgWait) * approved +
      num(approval('rejected')?.avgWait) * rejected;

    return {
      range: { from: from.toISOString(), to: to.toISOString(), days },
      totals: {
        workflows,
        runs,
        byStatus,
        successRate: ratio(
          byStatus.completed,
          byStatus.completed + byStatus.failed,
        ),
        avgDurationSeconds:
          totalsRow?.avgDuration == null
            ? null
            : Math.round(num(totalsRow.avgDuration)),
        promptTokens: num(totalsRow?.prompt),
        completionTokens: num(totalsRow?.completion),
        costUsd: round(cost),
        avgCostPerRunUsd: runs ? round(cost / runs) : null,
      },
      daily,
      byWorkflow: workflowRows.map((row) => {
        const workflowRuns = num(row.runs);
        const workflowCost = num(row.cost);
        return {
          workflowId: num(row.id),
          name: String(row.name),
          runs: workflowRuns,
          successRate: ratio(
            num(row.completed),
            num(row.completed) + num(row.failed),
          ),
          costUsd: round(workflowCost),
          avgCostUsd: workflowRuns ? round(workflowCost / workflowRuns) : null,
          avgDurationSeconds:
            row.avgDuration == null ? null : Math.round(num(row.avgDuration)),
        };
      }),
      byModel: modelRows.map((row) => ({
        model: row.model,
        steps: num(row.steps),
        promptTokens: num(row.prompt),
        completionTokens: num(row.completion),
        costUsd: round(num(row.cost)),
      })),
      approvals: {
        pending: num(approval('awaiting_approval')?.count),
        approved,
        rejected,
        approvalRate: ratio(approved, decided),
        avgWaitSeconds: decided ? Math.round(waitTotal / decided) : null,
      },
    };
  }
}

/** MySQL may return DATE() as a Date or a string depending on the driver. */
function toDateKey(value: string | Date): string {
  return value instanceof Date
    ? value.toISOString().slice(0, 10)
    : String(value).slice(0, 10);
}

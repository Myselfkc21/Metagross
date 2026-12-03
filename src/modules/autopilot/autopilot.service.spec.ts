import { BadRequestException, ConflictException } from '@nestjs/common';
import { Subject } from 'rxjs';
import { FindOperator, type Repository } from 'typeorm';
import { ExecutionStatus } from '../../common/status';
import type { AgentExecution } from '../../database/entities/agent-execution.entity';
import type { Execution } from '../../database/entities/execution.entity';
import {
  ImprovementStatus,
  type Improvement,
} from '../../database/entities/improvement.entity';
import type {
  ExecutionEventsService,
  ExecutionStreamEvent,
} from '../../redis/execution-events.service';
import type { AutopilotAiService } from '../../service/autopilot/autopilot-ai.service';
import type { AuthUser } from '../auth/auth.decorators';
import type { QuotaService } from '../auth/quota.service';
import type { ExecutionService } from '../execution/execution.service';
import type { WorkflowGraph } from '../workflow/dto/workflow-graph.dto';
import type { WorkflowService } from '../workflow/workflow.service';
import { AutopilotService, feedbackFor } from './autopilot.service';

type Row = Record<string, any>;

function matches(row: Row, where: Row): boolean {
  return Object.entries(where).every(([key, expected]) =>
    expected instanceof FindOperator
      ? (expected.value as unknown as unknown[]).includes(row[key])
      : row[key] === expected,
  );
}

/** In-memory stand-in for the slice of a TypeORM repository the service uses. */
class FakeRepo<T extends Row> {
  private nextId: number;
  constructor(public rows: T[] = []) {
    this.nextId = rows.length + 1;
  }
  create = (data: Partial<T>) => ({ ...data }) as T;
  save = (data: Partial<T>) => {
    const existing = this.rows.find((r) => r.id === data.id);
    if (existing) return Promise.resolve(Object.assign(existing, data));
    const row = { id: this.nextId++, ...data } as unknown as T;
    this.rows.push(row);
    return Promise.resolve(row);
  };
  findBy = (where: Row) =>
    Promise.resolve(this.rows.filter((r) => matches(r, where)));
  findOneBy = (where: Row) =>
    Promise.resolve(this.rows.find((r) => matches(r, where)) ?? null);
  findOneByOrFail = async (where: Row) => {
    const row = await this.findOneBy(where);
    if (!row) throw new Error('not found');
    return row;
  };
  findOne = ({ where }: { where: Row }) => this.findOneBy(where);
  findOneOrFail = ({ where }: { where: Row }) => this.findOneByOrFail(where);
  countBy = async (where: Row) => (await this.findBy(where)).length;
  update = (where: number | Row, patch: Partial<T>) => {
    const criteria = typeof where === 'number' ? { id: where } : where;
    const hits = this.rows.filter((r) => matches(r, criteria));
    hits.forEach((r) => Object.assign(r, patch));
    return Promise.resolve({ affected: hits.length });
  };
}

/** Lets queued promise callbacks (the background pipeline) run. */
const flush = () => new Promise((resolve) => setImmediate(resolve));

const user: AuthUser = { id: 1, email: 'a@b.c', name: 'Ada', isDemo: false };

// draft -> polish
const graph: WorkflowGraph = {
  nodes: [
    { id: 'draft', label: 'Drafter', prompt: 'Write a draft.' },
    { id: 'polish', label: 'Polisher', prompt: 'Polish it.' },
  ],
  edges: [{ source: 'draft', target: 'polish' }],
};

function setup({
  diagnosisNodeId = 'polish',
}: { diagnosisNodeId?: string } = {}) {
  const workflow = { id: 10, user_id: 1, name: 'Launch post', graph };
  const executions = new FakeRepo<Row>([
    {
      id: 1,
      user_id: 1,
      workflow_id: 10,
      kind: 'run',
      input: 'Announce v2',
      graph,
      status: ExecutionStatus.Completed,
      rating: -1,
      feedback: 'Far too long and full of jargon',
      error: null,
      cost_usd: 0.01,
    },
    {
      id: 2,
      user_id: 1,
      workflow_id: 10,
      kind: 'run',
      input: 'Announce v3',
      graph,
      status: ExecutionStatus.Completed,
      rating: null,
      feedback: null,
      error: null,
      cost_usd: 0.01,
    },
  ]);
  const steps = new FakeRepo<Row>([
    {
      id: 1,
      execution_id: 1,
      agent_id: 'draft',
      output: 'Draft',
      status: 'completed',
    },
    {
      id: 2,
      execution_id: 1,
      agent_id: 'polish',
      output: 'A very long post…',
      status: 'completed',
    },
  ]);
  const improvements = new FakeRepo<Row>();
  const events = new Subject<ExecutionStreamEvent>();

  const workflows = {
    findOne: jest.fn(() => Promise.resolve(workflow)),
    update: jest.fn(
      (_u: number, _id: number, { graph: g }: { graph: WorkflowGraph }) => {
        workflow.graph = g;
        return Promise.resolve(workflow);
      },
    ),
  };
  const executionService = {
    // Trials are created as running executions.
    launch: jest.fn(
      async (
        _u: AuthUser,
        workflowId: number,
        g: WorkflowGraph,
        input: string,
        { trialOf }: { trialOf: number },
      ) =>
        executions.save({
          user_id: 1,
          workflow_id: workflowId,
          kind: 'trial',
          improvement_id: trialOf,
          input,
          graph: g,
          status: ExecutionStatus.Running,
          cost_usd: null,
        }),
    ),
  };
  const ai = {
    diagnose: jest.fn().mockResolvedValue({
      rootCause: 'The Polisher has no length or audience guidance.',
      summary: 'Tell the Polisher to keep posts short and plain.',
      changes: [
        {
          nodeId: diagnosisNodeId,
          newPrompt: 'Polish it. Keep it under 120 words and avoid jargon.',
          rationale: 'Feedback said too long and jargon-heavy.',
        },
      ],
    }),
    judge: jest.fn().mockResolvedValue({
      scoreBefore: 3,
      scoreAfter: 8,
      reasoning: 'the revised version is concise.',
    }),
  };
  const quota = { consume: jest.fn(), refund: jest.fn() };

  const service = new AutopilotService(
    improvements as unknown as Repository<Improvement>,
    executions as unknown as Repository<Execution>,
    steps as unknown as Repository<AgentExecution>,
    workflows as unknown as WorkflowService,
    executionService as unknown as ExecutionService,
    ai as unknown as AutopilotAiService,
    quota as unknown as QuotaService,
    { events$: events } as unknown as ExecutionEventsService,
  );
  service.onModuleInit();

  /** Finishes a trial run the way the orchestrator would. */
  const finishTrial = async (output: string) => {
    const trial = executions.rows.find((r) => r.kind === 'trial')!;
    trial.status = ExecutionStatus.Completed;
    trial.cost_usd = 0.012;
    steps.rows.push(
      {
        id: 90,
        execution_id: trial.id,
        agent_id: 'draft',
        output: 'Draft',
        status: 'completed',
      },
      {
        id: 91,
        execution_id: trial.id,
        agent_id: 'polish',
        output,
        status: 'completed',
      },
    );
    events.next({
      type: 'execution',
      executionId: trial.id,
      status: ExecutionStatus.Completed,
    });
    await flush();
    await flush();
  };

  return {
    service,
    improvements,
    executions,
    workflow,
    workflows,
    executionService,
    ai,
    quota,
    finishTrial,
  };
}

describe('AutopilotService', () => {
  it('needs feedback to learn from', async () => {
    const t = setup();
    await expect(
      t.service.create(user, { workflowId: 10, executionIds: [2] }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(t.quota.consume).not.toHaveBeenCalled();
  });

  it('diagnoses, tests the fix on the failing input, and judges the result', async () => {
    const t = setup();
    const created = await t.service.create(user, {
      workflowId: 10,
      executionIds: [1],
    });
    expect(created.status).toBe(ImprovementStatus.Diagnosing);
    await flush();

    // Diagnosis produced a change and a trial run of the proposed graph.
    let improvement = t.improvements.rows[0];
    expect(improvement.status).toBe(ImprovementStatus.Testing);
    expect(improvement.changes).toEqual([
      expect.objectContaining({
        nodeId: 'polish',
        label: 'Polisher',
        before: 'Polish it.',
        after: 'Polish it. Keep it under 120 words and avoid jargon.',
      }),
    ]);
    const [, workflowId, trialGraph, input, options] =
      t.executionService.launch.mock.calls[0];
    expect([workflowId, input, options]).toEqual([
      10,
      'Announce v2',
      { trialOf: improvement.id },
    ]);
    expect(trialGraph.nodes[1].prompt).toContain('under 120 words');

    // When the trial finishes, the judge compares final outputs.
    await t.finishTrial('A short, plain post.');
    improvement = t.improvements.rows[0];
    expect(improvement.status).toBe(ImprovementStatus.Ready);
    expect(t.ai.judge).toHaveBeenCalledWith(
      'Announce v2',
      'Far too long and full of jargon',
      'A very long post…',
      'A short, plain post.',
    );
    expect(improvement.results[0]).toMatchObject({
      verdict: 'improved',
      scoreBefore: 3,
      scoreAfter: 8,
      costBefore: 0.01,
      costAfter: 0.012,
    });
  });

  it('applies the change to the workflow and can revert it', async () => {
    const t = setup();
    const { id } = await t.service.create(user, {
      workflowId: 10,
      executionIds: [1],
    });
    await flush();
    await t.finishTrial('Short.');

    await t.service.apply(1, id);
    expect(t.workflow.graph.nodes[1].prompt).toContain('under 120 words');
    expect(t.improvements.rows[0].status).toBe(ImprovementStatus.Applied);
    await expect(t.service.apply(1, id)).rejects.toBeInstanceOf(
      ConflictException,
    );

    await t.service.revert(1, id);
    expect(t.workflow.graph.nodes[1].prompt).toBe('Polish it.');
    expect(t.improvements.rows[0].status).toBe(ImprovementStatus.Ready);
  });

  it('supersedes other pending suggestions when one is applied', async () => {
    const t = setup();
    const first = await t.service.create(user, {
      workflowId: 10,
      executionIds: [1],
    });
    await flush();
    await t.finishTrial('Short.');
    // A second suggestion for the same workflow, also ready.
    t.improvements.rows.push({
      ...t.improvements.rows[0],
      id: 99,
      status: ImprovementStatus.Ready,
    });

    await t.service.apply(1, first.id);
    expect(t.improvements.rows.find((r) => r.id === 99)).toMatchObject({
      status: ImprovementStatus.Dismissed,
      error: `Superseded by improvement #${first.id}`,
    });
  });

  it('fails cleanly when the diagnosis names no editable step', async () => {
    const t = setup({ diagnosisNodeId: 'nope' });
    await t.service.create(user, { workflowId: 10, executionIds: [1] });
    await flush();
    expect(t.improvements.rows[0]).toMatchObject({
      status: ImprovementStatus.Failed,
      error: expect.stringContaining('couldn’t find a change'),
    });
    expect(t.executionService.launch).not.toHaveBeenCalled();
  });
});

describe('feedbackFor', () => {
  it('uses a thumbs-down comment, a rejection note, or an extra note', () => {
    const run = (patch: Partial<Execution>) =>
      ({ rating: null, feedback: null, error: null, ...patch }) as Execution;
    expect(feedbackFor(run({ rating: -1, feedback: 'Wrong totals' }))).toBe(
      'Wrong totals',
    );
    expect(feedbackFor(run({ rating: 1, feedback: 'Great' }))).toBe('');
    expect(
      feedbackFor(
        run({ error: 'Rejected at approval step "review": Off-brand' }),
      ),
    ).toBe('Rejected at approval step "review": Off-brand');
    expect(feedbackFor(run({}), 'Be more formal')).toBe('Be more formal');
  });
});

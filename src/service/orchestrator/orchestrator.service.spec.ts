import { ConflictException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Queue } from 'bullmq';
import type Redis from 'ioredis';
import { FindOperator, Repository } from 'typeorm';
import { AgentStatus, ExecutionStatus } from '../../common/status';
import type { AppConfig } from '../../config/configuration';
import type { AgentExecution } from '../../database/entities/agent-execution.entity';
import type { Execution } from '../../database/entities/execution.entity';
import type { WorkflowGraph } from '../../modules/workflow/dto/workflow-graph.dto';
import type {
  ExecutionEventsService,
  ExecutionStreamEvent,
} from '../../redis/execution-events.service';
import { DagService } from '../dag/dag.service';
import { AgentJobData, OrchestratorService } from './orchestrator.service';

/** Just enough of ioredis for the orchestrator, backed by in-memory maps. */
class FakeRedis {
  strings = new Map<string, string>();
  sets = new Map<string, Set<string>>();

  set(key: string, value: string) {
    this.strings.set(key, value);
    return Promise.resolve('OK');
  }
  get(key: string) {
    return Promise.resolve(this.strings.get(key) ?? null);
  }
  mget(keys: string[]) {
    return Promise.resolve(keys.map((k) => this.strings.get(k) ?? null));
  }
  sismember(key: string, member: string) {
    return Promise.resolve(this.sets.get(key)?.has(member) ? 1 : 0);
  }
  scard(key: string) {
    return Promise.resolve(this.sets.get(key)?.size ?? 0);
  }
  del(...keys: string[]) {
    for (const key of keys) {
      this.strings.delete(key);
      this.sets.delete(key);
    }
    return Promise.resolve(keys.length);
  }
  private sadd(key: string, member: string) {
    const set = this.sets.get(key) ?? new Set<string>();
    this.sets.set(key, set);
    if (set.has(member)) return 0;
    set.add(member);
    return 1;
  }
  multi() {
    const results: [null, unknown][] = [];
    const chain = {
      sadd: (key: string, member: string) => {
        results.push([null, this.sadd(key, member)]);
        return chain;
      },
      expire: () => {
        results.push([null, 1]);
        return chain;
      },
      exec: () => Promise.resolve(results),
    };
    return chain;
  }
}

type Row = Record<string, unknown>;

/** Does `row` satisfy a TypeORM-style `where` (plain values and `In(...)`)? */
function matches(row: Row, where: Row): boolean {
  return Object.entries(where).every(([key, expected]) =>
    expected instanceof FindOperator
      ? (expected.value as unknown as unknown[]).includes(row[key])
      : row[key] === expected,
  );
}

/** In-memory stand-in for a TypeORM repository. */
class FakeRepository<T extends Row> {
  constructor(public rows: T[]) {}

  update(where: number | Row, patch: Partial<T>) {
    const criteria = typeof where === 'number' ? { id: where } : where;
    const hits = this.rows.filter((row) => matches(row, criteria));
    for (const row of hits) Object.assign(row, patch);
    return Promise.resolve({ affected: hits.length });
  }
  findOne({ where }: { where: Row }) {
    return Promise.resolve(this.rows.find((r) => matches(r, where)) ?? null);
  }
  findOneBy(where: Row) {
    return this.findOne({ where });
  }
  countBy(where: Row) {
    return Promise.resolve(this.rows.filter((r) => matches(r, where)).length);
  }

  /** Supports the orchestrator's `SET col = col + :param` usage update. */
  createQueryBuilder() {
    let increments: Row = {};
    let id: unknown;
    let params: Record<string, number | null> = {};
    const chain = {
      update: () => chain,
      set: (values: Row) => ((increments = values), chain),
      where: (_sql: string, p: { id: unknown }) => ((id = p.id), chain),
      setParameters: (p: typeof params) => ((params = p), chain),
      execute: () => {
        const row = this.rows.find((r) => r.id === id) as Row;
        const param = {
          prompt_tokens: 'prompt',
          completion_tokens: 'completion',
          cost_usd: 'cost',
        } as const;
        for (const column of Object.keys(increments) as Array<
          keyof typeof param
        >) {
          row[column] =
            Number(row[column] ?? 0) + Number(params[param[column]]);
        }
        return Promise.resolve();
      },
    };
    return chain;
  }
}

const ID = 7;

/** A finished agent's result, as the worker reports it. */
const result = (output: string, model = 'gpt-4o-mini') => ({
  output,
  model,
  usage: { promptTokens: 1000, completionTokens: 500 },
});

/**
 * Builds an orchestrator over in-memory fakes and starts an execution of
 * `graph`. Returns handles for inspecting what happened.
 */
async function setup(graph: WorkflowGraph, { autoApprove = false } = {}) {
  const redis = new FakeRedis();
  const jobs: AgentJobData[] = [];
  const events: ExecutionStreamEvent[] = [];
  const executions = new FakeRepository<Row>([
    {
      id: ID,
      status: ExecutionStatus.Pending,
      prompt_tokens: 0,
      completion_tokens: 0,
      cost_usd: null,
    },
  ]);
  const agents = new FakeRepository<Row>(
    graph.nodes.map((node, i) => ({
      id: i + 1,
      execution_id: ID,
      agent_id: node.id,
      status: AgentStatus.Queued,
      output: null,
    })),
  );

  const orchestrator = new OrchestratorService(
    new DagService(),
    {
      publish: (event: ExecutionStreamEvent) => {
        events.push(event);
        return Promise.resolve();
      },
    } as unknown as ExecutionEventsService,
    {
      add: (_name: string, data: AgentJobData) => {
        jobs.push(data);
        return Promise.resolve();
      },
    } as unknown as Queue<AgentJobData>,
    redis as unknown as Redis,
    executions as unknown as Repository<Execution>,
    agents as unknown as Repository<AgentExecution>,
    { get: () => 3600 } as unknown as ConfigService<AppConfig, true>,
  );

  await orchestrator.start({ id: ID, input: 'task' } as Execution, graph, {
    autoApprove,
  });

  return {
    orchestrator,
    redis,
    jobs,
    events,
    enqueued: () => jobs.map((job) => job.agentId),
    executionStatus: () => executions.rows[0].status,
    executionError: () => executions.rows[0].error,
    agentStatus: (agentId: string) =>
      agents.rows.find((row) => row.agent_id === agentId)?.status,
    agentOutput: (agentId: string) =>
      agents.rows.find((row) => row.agent_id === agentId)?.output,
    agent: (agentId: string) =>
      agents.rows.find((row) => row.agent_id === agentId)!,
    execution: () => executions.rows[0],
  };
}

const node = (id: string, extra = {}) => ({ id, prompt: `do ${id}`, ...extra });
const edge = (source: string, target: string) => ({ source, target });

describe('OrchestratorService', () => {
  // a -> b -> d
  // a -> c -> d
  const diamond: WorkflowGraph = {
    nodes: ['a', 'b', 'c', 'd'].map((id) => node(id)),
    edges: [edge('a', 'b'), edge('a', 'c'), edge('b', 'd'), edge('c', 'd')],
  };

  describe('scheduling', () => {
    it('starts the execution and enqueues only the root nodes', async () => {
      const t = await setup(diamond);
      expect(t.executionStatus()).toBe(ExecutionStatus.Running);
      expect(t.enqueued()).toEqual(['a']);
      expect(t.events[0]).toMatchObject({
        type: 'execution',
        status: ExecutionStatus.Running,
      });
    });

    it('passes a single upstream output through unchanged', async () => {
      const t = await setup(diamond);
      await t.orchestrator.onAgentCompleted(ID, 'a', result('A says hi'));
      expect(t.enqueued()).toEqual(['a', 'b', 'c']);
      expect(t.jobs[1].upstreamContext).toBe('A says hi');
    });

    it('waits for every dependency, then merges their outputs', async () => {
      const t = await setup(diamond);
      await t.orchestrator.onAgentCompleted(ID, 'a', result('A'));
      await t.orchestrator.onAgentCompleted(ID, 'b', result('B'));
      expect(t.enqueued()).not.toContain('d');

      await t.orchestrator.onAgentCompleted(ID, 'c', result('C'));
      expect(t.enqueued()).toEqual(['a', 'b', 'c', 'd']);
      expect(t.jobs[3].upstreamContext).toBe('### b\n\nB\n\n### c\n\nC');
    });

    it('enqueues a fan-in node once even if parents finish concurrently', async () => {
      const t = await setup(diamond);
      await t.orchestrator.onAgentCompleted(ID, 'a', result('A'));
      await Promise.all([
        t.orchestrator.onAgentCompleted(ID, 'b', result('B')),
        t.orchestrator.onAgentCompleted(ID, 'c', result('C')),
      ]);
      expect(t.enqueued().filter((id) => id === 'd')).toHaveLength(1);
    });

    it('completes the execution after the last node, exactly once', async () => {
      const t = await setup(diamond);
      for (const id of ['a', 'b', 'c', 'd']) {
        await t.orchestrator.onAgentCompleted(ID, id, result(id));
      }
      expect(t.executionStatus()).toBe(ExecutionStatus.Completed);
      const completions = t.events.filter(
        (e) => e.type === 'execution' && e.status === ExecutionStatus.Completed,
      );
      expect(completions).toHaveLength(1);
      expect(t.redis.sets.size).toBe(0);
    });
  });

  describe('usage', () => {
    it('records each step’s tokens and cost and totals them on the run', async () => {
      const t = await setup(diamond);
      await t.orchestrator.onAgentCompleted(ID, 'a', result('A', 'gpt-4o'));
      await t.orchestrator.onAgentCompleted(
        ID,
        'b',
        result('B', 'gpt-4o-mini'),
      );

      expect(t.agent('a')).toMatchObject({
        model: 'gpt-4o',
        prompt_tokens: 1000,
        completion_tokens: 500,
        cost_usd: 0.0075,
      });
      expect(t.agent('b').cost_usd).toBe(0.00045);
      expect(t.execution()).toMatchObject({
        prompt_tokens: 2000,
        completion_tokens: 1000,
      });
      expect(t.execution().cost_usd).toBeCloseTo(0.00795, 8);
    });

    it('tracks tokens but leaves cost empty for unpriced models', async () => {
      const t = await setup(diamond);
      await t.orchestrator.onAgentCompleted(
        ID,
        'a',
        result('A', 'mystery-model'),
      );
      expect(t.agent('a').cost_usd).toBeNull();
      expect(t.execution().cost_usd).toBeNull();
      expect(t.execution().prompt_tokens).toBe(1000);
    });
  });

  describe('failures and cancellation', () => {
    it('fails the execution, records why, and skips what never ran', async () => {
      const t = await setup(diamond);
      await t.orchestrator.onAgentCompleted(ID, 'a', result('A'));
      await t.orchestrator.onAgentFailed(ID, 'b', 'model timed out');

      expect(t.executionStatus()).toBe(ExecutionStatus.Failed);
      expect(t.executionError()).toBe('Step "b" failed: model timed out');
      expect(t.agentStatus('b')).toBe(AgentStatus.Failed);
      expect(t.agentStatus('d')).toBe(AgentStatus.Skipped);

      // c was already running; when it finishes, d must not be scheduled.
      await t.orchestrator.onAgentCompleted(ID, 'c', result('C'));
      expect(t.enqueued()).not.toContain('d');
      expect(t.executionStatus()).toBe(ExecutionStatus.Failed);
    });

    it('cancels an active execution and refuses to cancel twice', async () => {
      const t = await setup(diamond);
      await t.orchestrator.cancel(ID);

      expect(t.executionStatus()).toBe(ExecutionStatus.Cancelled);
      expect(t.agentStatus('b')).toBe(AgentStatus.Skipped);
      expect(await t.orchestrator.isActive(ID)).toBe(false);
      await expect(t.orchestrator.cancel(ID)).rejects.toBeInstanceOf(
        ConflictException,
      );
    });
  });

  describe('approval steps', () => {
    // draft -> review (approval) -> publish
    const withApproval: WorkflowGraph = {
      nodes: [
        node('draft'),
        { id: 'review', type: 'approval' },
        node('publish'),
      ],
      edges: [edge('draft', 'review'), edge('review', 'publish')],
    };

    it('pauses at an approval step with the content to review', async () => {
      const t = await setup(withApproval);
      await t.orchestrator.onAgentCompleted(ID, 'draft', result('The draft'));

      expect(t.enqueued()).toEqual(['draft']); // approval steps never hit the queue
      expect(t.agentStatus('review')).toBe(AgentStatus.AwaitingApproval);
      expect(t.agentOutput('review')).toBe('The draft');
      expect(t.executionStatus()).toBe(ExecutionStatus.AwaitingApproval);
    });

    it('resumes on approval and passes the reviewer note downstream', async () => {
      const t = await setup(withApproval);
      await t.orchestrator.onAgentCompleted(ID, 'draft', result('The draft'));
      await t.orchestrator.resolveApproval(ID, 'review', true, 'Ship it');

      expect(t.agentStatus('review')).toBe(AgentStatus.Completed);
      expect(t.executionStatus()).toBe(ExecutionStatus.Running);
      expect(t.enqueued()).toEqual(['draft', 'publish']);
      expect(t.jobs[1].upstreamContext).toBe(
        'The draft\n\n**Reviewer note:** Ship it',
      );

      await t.orchestrator.onAgentCompleted(ID, 'publish', result('Done'));
      expect(t.executionStatus()).toBe(ExecutionStatus.Completed);
    });

    it('cancels the execution on rejection', async () => {
      const t = await setup(withApproval);
      await t.orchestrator.onAgentCompleted(ID, 'draft', result('The draft'));
      await t.orchestrator.resolveApproval(ID, 'review', false, 'Off-brand');

      expect(t.agentStatus('review')).toBe(AgentStatus.Rejected);
      expect(t.agentStatus('publish')).toBe(AgentStatus.Skipped);
      expect(t.executionStatus()).toBe(ExecutionStatus.Cancelled);
      expect(t.executionError()).toBe(
        'Rejected at approval step "review": Off-brand',
      );
    });

    it('passes approval steps straight through in trial runs', async () => {
      const t = await setup(withApproval, { autoApprove: true });
      await t.orchestrator.onAgentCompleted(ID, 'draft', result('The draft'));

      expect(t.agentStatus('review')).toBe(AgentStatus.Completed);
      expect(t.executionStatus()).toBe(ExecutionStatus.Running);
      expect(t.enqueued()).toEqual(['draft', 'publish']);
      expect(t.jobs[1].upstreamContext).toBe('The draft');
    });

    it('rejects decisions on steps that are not waiting', async () => {
      const t = await setup(withApproval);
      await expect(
        t.orchestrator.resolveApproval(ID, 'review', true),
      ).rejects.toBeInstanceOf(ConflictException);

      await t.orchestrator.onAgentCompleted(ID, 'draft', result('The draft'));
      await t.orchestrator.resolveApproval(ID, 'review', true);
      await expect(
        t.orchestrator.resolveApproval(ID, 'review', true),
      ).rejects.toBeInstanceOf(ConflictException);
    });
  });
});

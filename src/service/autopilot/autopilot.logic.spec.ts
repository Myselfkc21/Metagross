import type { WorkflowGraph } from '../../modules/workflow/dto/workflow-graph.dto';
import {
  applyChanges,
  describeRun,
  describeWorkflow,
  finalOutput,
  sinkIds,
  toVerdict,
  truncate,
} from './autopilot.logic';

// draft -> review (approval) -> polish
const graph: WorkflowGraph = {
  nodes: [
    { id: 'draft', label: 'Drafter', prompt: 'Write a draft.' },
    { id: 'review', type: 'approval', label: 'Review' },
    { id: 'polish', label: 'Polisher', prompt: 'Polish it.' },
  ],
  edges: [
    { source: 'draft', target: 'review' },
    { source: 'review', target: 'polish' },
  ],
};

describe('autopilot logic', () => {
  it('finds the steps whose output is the result', () => {
    expect(sinkIds(graph)).toEqual(['polish']);
    expect(
      finalOutput(graph, [
        { agent_id: 'draft', output: 'D' },
        { agent_id: 'polish', output: 'Final' },
      ]),
    ).toBe('Final');
  });

  it('heads each output when a workflow has several results', () => {
    const forked: WorkflowGraph = {
      nodes: [
        { id: 'a', label: 'Summary' },
        { id: 'b', label: 'Email' },
      ],
      edges: [],
    };
    expect(
      finalOutput(forked, [
        { agent_id: 'a', output: 'S' },
        { agent_id: 'b', output: 'E' },
      ]),
    ).toBe('### Summary\n\nS\n\n### Email\n\nE');
  });

  it('describes structure and instructions for the diagnosis', () => {
    const text = describeWorkflow(graph);
    expect(text).toContain('[draft] "Drafter" (agent; receives the run input)');
    expect(text).toContain('Instructions: Write a draft.');
    expect(text).toContain(
      '[review] "Review" (human approval step; receives output of: Drafter)',
    );
  });

  it('includes the feedback and every step’s output in a run trace', () => {
    const text = describeRun(graph, 'Launch post', 'Too long', [
      { agent_id: 'draft', output: 'Draft text', status: 'completed' } as never,
    ]);
    expect(text).toContain('What the person said was wrong: Too long');
    expect(text).toContain('#### Drafter [draft] (completed)\nDraft text');
    expect(text).toContain('#### Polisher [polish] (not run)');
  });

  it('applies prompt changes to agents only', () => {
    const next = applyChanges(graph, [
      { nodeId: 'polish', after: 'Polish it. Keep it under 100 words.' },
      { nodeId: 'review', after: 'ignored' },
      { nodeId: 'missing', after: 'ignored' },
    ]);
    expect(next.nodes[2].prompt).toBe('Polish it. Keep it under 100 words.');
    expect(next.nodes[1]).toEqual(graph.nodes[1]);
    expect(next.edges).toBe(graph.edges);
  });

  it('treats a one-point difference as noise', () => {
    expect(toVerdict(4, 8)).toBe('improved');
    expect(toVerdict(8, 4)).toBe('worse');
    expect(toVerdict(7, 8)).toBe('same');
  });

  it('truncates long outputs', () => {
    expect(truncate('x'.repeat(10), 4)).toBe('xxxx\n…[truncated]');
    expect(truncate('short', 10)).toBe('short');
  });
});

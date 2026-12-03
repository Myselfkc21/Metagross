/**
 * Pure helpers for Autopilot: building traces, applying prompt changes, and
 * reading results. Kept free of I/O so they are easy to test.
 */
import type { AgentExecution } from '../../database/entities/agent-execution.entity';
import type { PromptChange } from '../../database/entities/improvement.entity';
import {
  isApprovalNode,
  nodeLabel,
  type WorkflowGraph,
} from '../../modules/workflow/dto/workflow-graph.dto';

/** Longest excerpt of any single output sent to the model. */
const MAX_OUTPUT_CHARS = 3500;

export function truncate(text: string, max = MAX_OUTPUT_CHARS): string {
  return text.length <= max ? text : `${text.slice(0, max)}\n…[truncated]`;
}

/** Steps with no outgoing edges: their outputs are the workflow's result. */
export function sinkIds(graph: WorkflowGraph): string[] {
  const sources = new Set(graph.edges.map((e) => e.source));
  return graph.nodes.filter((n) => !sources.has(n.id)).map((n) => n.id);
}

/** The final result of a run: the outputs of its sink steps. */
export function finalOutput(
  graph: WorkflowGraph,
  steps: Pick<AgentExecution, 'agent_id' | 'output'>[],
): string {
  const outputs = new Map(steps.map((s) => [s.agent_id, s.output ?? '']));
  const labels = new Map(graph.nodes.map((n) => [n.id, nodeLabel(n)]));
  const sinks = sinkIds(graph);
  if (sinks.length === 1) return outputs.get(sinks[0]) ?? '';
  return sinks
    .map((id) => `### ${labels.get(id)}\n\n${outputs.get(id) ?? ''}`)
    .join('\n\n');
}

/** Describes the workflow's structure and instructions for the model. */
export function describeWorkflow(graph: WorkflowGraph): string {
  const labels = new Map(graph.nodes.map((n) => [n.id, nodeLabel(n)]));
  return graph.nodes
    .map((node) => {
      const inputs = graph.edges
        .filter((e) => e.target === node.id)
        .map((e) => labels.get(e.source));
      const from = inputs.length
        ? `receives output of: ${inputs.join(', ')}`
        : 'receives the run input';
      return isApprovalNode(node)
        ? `- [${node.id}] "${nodeLabel(node)}" (human approval step; ${from})`
        : `- [${node.id}] "${nodeLabel(node)}" (agent; ${from})\n  Instructions: ${node.prompt ?? ''}`;
    })
    .join('\n');
}

/** One run, step by step, as the diagnosis model sees it. */
export function describeRun(
  graph: WorkflowGraph,
  input: string,
  feedback: string,
  steps: Pick<AgentExecution, 'agent_id' | 'output' | 'status'>[],
): string {
  const byId = new Map(steps.map((s) => [s.agent_id, s]));
  const body = graph.nodes
    .map((node) => {
      const step = byId.get(node.id);
      return `#### ${nodeLabel(node)} [${node.id}] (${step?.status ?? 'not run'})\n${truncate(step?.output ?? '(no output)')}`;
    })
    .join('\n\n');
  return `Run input: ${input}\n\nWhat the person said was wrong: ${feedback}\n\nStep outputs:\n\n${body}`;
}

/**
 * Applies prompt changes to a graph by node id. Nodes that no longer exist,
 * or are not agents, are left alone.
 */
export function applyChanges(
  graph: WorkflowGraph,
  changes: Pick<PromptChange, 'nodeId' | 'after'>[],
): WorkflowGraph {
  const byId = new Map(changes.map((c) => [c.nodeId, c.after]));
  return {
    ...graph,
    nodes: graph.nodes.map((node) =>
      byId.has(node.id) && !isApprovalNode(node)
        ? { ...node, prompt: byId.get(node.id) }
        : node,
    ),
  };
}

/** Turns a judge's two scores into a verdict; a 1-point gap is noise. */
export function toVerdict(
  scoreBefore: number,
  scoreAfter: number,
): 'improved' | 'worse' | 'same' {
  if (scoreAfter - scoreBefore >= 2) return 'improved';
  if (scoreBefore - scoreAfter >= 2) return 'worse';
  return 'same';
}

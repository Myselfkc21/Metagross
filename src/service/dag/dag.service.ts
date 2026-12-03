import { Injectable } from '@nestjs/common';
import {
  isApprovalNode,
  type WorkflowEdgeDto,
  type WorkflowGraph,
  type WorkflowNodeDto,
} from '../../modules/workflow/dto/workflow-graph.dto';

/** Maps each node id to the ids of the nodes it depends on. */
export type DependencyMap = Record<string, string[]>;

@Injectable()
export class DagService {
  /**
   * Checks that a graph is a well-formed DAG: unique node ids, edges that
   * point at existing nodes, no self-loops or duplicate edges, and no cycles.
   *
   * @returns a list of human-readable problems; empty when the graph is valid.
   */
  validateStructure(graph: WorkflowGraph): string[] {
    const errors: string[] = [];
    const ids = new Set<string>();

    for (const node of graph.nodes) {
      if (ids.has(node.id)) errors.push(`Duplicate node id "${node.id}"`);
      ids.add(node.id);
    }

    const seenEdges = new Set<string>();
    for (const { source, target } of graph.edges) {
      if (!ids.has(source))
        errors.push(`Edge source "${source}" is not a node`);
      if (!ids.has(target))
        errors.push(`Edge target "${target}" is not a node`);
      if (source === target) errors.push(`Node "${source}" depends on itself`);
      const key = `${source}->${target}`;
      if (seenEdges.has(key)) errors.push(`Duplicate edge ${key}`);
      seenEdges.add(key);
    }

    if (errors.length === 0) {
      const cycle = this.findCycle(graph.nodes, graph.edges);
      if (cycle) errors.push(`Graph contains a cycle: ${cycle.join(' -> ')}`);
    }

    return errors;
  }

  /**
   * Checks that a structurally valid graph has everything needed to run.
   *
   * @param knownTools names of the tools the agent runtime can execute
   */
  validateExecutable(graph: WorkflowGraph, knownTools: Set<string>): string[] {
    const errors = this.validateStructure(graph);
    if (graph.nodes.length === 0) errors.push('Workflow has no nodes');

    for (const node of graph.nodes) {
      if (isApprovalNode(node)) {
        if (node.tools?.length) {
          errors.push(`Approval step "${node.id}" cannot use tools`);
        }
        continue;
      }
      if (!node.prompt?.trim()) {
        errors.push(`Node "${node.id}" has no prompt`);
      }
      for (const tool of node.tools ?? []) {
        const name = tool.type === 'function' ? tool.function?.name : undefined;
        if (!name || !knownTools.has(name)) {
          errors.push(
            `Node "${node.id}" uses unknown tool "${name ?? '(unnamed)'}". ` +
              `Available tools: ${[...knownTools].join(', ') || 'none'}`,
          );
        }
      }
    }
    return errors;
  }

  /** Builds the dependency map in O(nodes + edges). Assumes a valid graph. */
  buildDependencyMap(
    nodes: WorkflowNodeDto[],
    edges: WorkflowEdgeDto[],
  ): DependencyMap {
    const dependencyMap: DependencyMap = {};
    for (const node of nodes) dependencyMap[node.id] = [];
    for (const { source, target } of edges) {
      dependencyMap[target].push(source);
    }
    return dependencyMap;
  }

  /** Nodes with no dependencies, i.e. the ones that can start immediately. */
  getRootAgents(dependencyMap: DependencyMap): string[] {
    return Object.keys(dependencyMap).filter(
      (agentId) => dependencyMap[agentId].length === 0,
    );
  }

  /** Nodes that directly depend on `agentId`. */
  getDependents(dependencyMap: DependencyMap, agentId: string): string[] {
    return Object.keys(dependencyMap).filter((key) =>
      dependencyMap[key].includes(agentId),
    );
  }

  /** Returns one cycle as a list of node ids, or null if the graph is acyclic. */
  private findCycle(
    nodes: WorkflowNodeDto[],
    edges: WorkflowEdgeDto[],
  ): string[] | null {
    const adjacency = new Map<string, string[]>();
    for (const node of nodes) adjacency.set(node.id, []);
    for (const { source, target } of edges) adjacency.get(source)!.push(target);

    const enum Mark {
      Visiting = 1,
      Done = 2,
    }
    const marks = new Map<string, Mark>();
    const stack: string[] = [];

    const visit = (id: string): string[] | null => {
      marks.set(id, Mark.Visiting);
      stack.push(id);
      for (const next of adjacency.get(id)!) {
        const mark = marks.get(next);
        if (mark === Mark.Visiting) {
          return [...stack.slice(stack.indexOf(next)), next];
        }
        if (mark === undefined) {
          const cycle = visit(next);
          if (cycle) return cycle;
        }
      }
      stack.pop();
      marks.set(id, Mark.Done);
      return null;
    };

    for (const node of nodes) {
      if (!marks.has(node.id)) {
        const cycle = visit(node.id);
        if (cycle) return cycle;
      }
    }
    return null;
  }
}

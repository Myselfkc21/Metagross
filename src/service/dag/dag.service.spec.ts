import { DagService } from './dag.service';
import type { WorkflowGraph } from '../../modules/workflow/dto/workflow-graph.dto';

const node = (id: string, extra = {}) => ({ id, prompt: `do ${id}`, ...extra });
const edge = (source: string, target: string) => ({ source, target });

describe('DagService', () => {
  const dag = new DagService();

  // a -> b -> d
  // a -> c -> d
  const diamond: WorkflowGraph = {
    nodes: [node('a'), node('b'), node('c'), node('d')],
    edges: [edge('a', 'b'), edge('a', 'c'), edge('b', 'd'), edge('c', 'd')],
  };

  describe('buildDependencyMap', () => {
    it('maps every node to its upstream dependencies', () => {
      expect(dag.buildDependencyMap(diamond.nodes, diamond.edges)).toEqual({
        a: [],
        b: ['a'],
        c: ['a'],
        d: ['b', 'c'],
      });
    });
  });

  describe('getRootAgents / getDependents', () => {
    const map = dag.buildDependencyMap(diamond.nodes, diamond.edges);

    it('returns nodes without dependencies as roots', () => {
      expect(dag.getRootAgents(map)).toEqual(['a']);
    });

    it('returns direct dependents only', () => {
      expect(dag.getDependents(map, 'a')).toEqual(['b', 'c']);
      expect(dag.getDependents(map, 'b')).toEqual(['d']);
      expect(dag.getDependents(map, 'd')).toEqual([]);
    });
  });

  describe('validateStructure', () => {
    it('accepts a valid DAG', () => {
      expect(dag.validateStructure(diamond)).toEqual([]);
    });

    it('accepts an empty graph', () => {
      expect(dag.validateStructure({ nodes: [], edges: [] })).toEqual([]);
    });

    it('rejects edges pointing at missing nodes', () => {
      const errors = dag.validateStructure({
        nodes: [node('a')],
        edges: [edge('a', 'ghost')],
      });
      expect(errors).toEqual(['Edge target "ghost" is not a node']);
    });

    it('rejects duplicate node ids and self-loops', () => {
      const errors = dag.validateStructure({
        nodes: [node('a'), node('a')],
        edges: [edge('a', 'a')],
      });
      expect(errors).toEqual(
        expect.arrayContaining([
          'Duplicate node id "a"',
          'Node "a" depends on itself',
        ]),
      );
    });

    it('detects cycles and reports the path', () => {
      const errors = dag.validateStructure({
        nodes: [node('a'), node('b'), node('c')],
        edges: [edge('a', 'b'), edge('b', 'c'), edge('c', 'a')],
      });
      expect(errors).toEqual(['Graph contains a cycle: a -> b -> c -> a']);
    });
  });

  describe('validateExecutable', () => {
    const tools = new Set(['get_time']);

    it('requires at least one node', () => {
      expect(dag.validateExecutable({ nodes: [], edges: [] }, tools)).toEqual([
        'Workflow has no nodes',
      ]);
    });

    it('requires a prompt on every node', () => {
      const errors = dag.validateExecutable(
        { nodes: [node('a', { prompt: '  ' })], edges: [] },
        tools,
      );
      expect(errors).toEqual(['Node "a" has no prompt']);
    });

    it('rejects tools the runtime cannot execute', () => {
      const errors = dag.validateExecutable(
        {
          nodes: [
            node('a', {
              tools: [
                { type: 'function', function: { name: 'get_time' } },
                { type: 'function', function: { name: 'launch_rocket' } },
              ],
            }),
          ],
          edges: [],
        },
        tools,
      );
      expect(errors).toHaveLength(1);
      expect(errors[0]).toContain('unknown tool "launch_rocket"');
    });
  });
});

describe('DagService approval steps', () => {
  const dag = new DagService();

  it('does not require a prompt on approval steps', () => {
    expect(
      dag.validateExecutable(
        { nodes: [{ id: 'review', type: 'approval' }], edges: [] },
        new Set(),
      ),
    ).toEqual([]);
  });

  it('accepts the legacy "hitl" type', () => {
    expect(
      dag.validateExecutable(
        { nodes: [{ id: 'hitl', type: 'HITL' }], edges: [] },
        new Set(),
      ),
    ).toEqual([]);
  });

  it('rejects tools on approval steps', () => {
    expect(
      dag.validateExecutable(
        {
          nodes: [
            {
              id: 'review',
              type: 'approval',
              tools: [{ type: 'function', function: { name: 'get_time' } }],
            },
          ],
          edges: [],
        },
        new Set(['get_time']),
      ),
    ).toEqual(['Approval step "review" cannot use tools']);
  });
});

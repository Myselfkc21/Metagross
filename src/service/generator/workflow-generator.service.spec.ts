import { UnprocessableEntityException } from '@nestjs/common';
import type { AgentService } from '../agent/agent.service';
import { DagService } from '../dag/dag.service';
import {
  type GeneratedDesign,
  toWorkflow,
  WorkflowGeneratorService,
} from './workflow-generator.service';

const step = (
  id: string,
  dependsOn: string[] = [],
  extra: Partial<GeneratedDesign['steps'][number]> = {},
) => ({
  id,
  label: id,
  kind: 'agent' as const,
  prompt: `do ${id}`,
  tools: [],
  dependsOn,
  ...extra,
});

const design = (steps: GeneratedDesign['steps']) => ({
  name: 'Hiring screen',
  description: 'Screens applicants',
  sampleInput: 'A CV',
  steps,
});

describe('toWorkflow', () => {
  it('turns dependencies into edges and approval steps into approval nodes', () => {
    const workflow = toWorkflow(
      design([
        step('intake'),
        step('review', ['intake'], { kind: 'approval', prompt: '' }),
        step('notify', ['review'], { tools: ['get_time', 'not_a_tool'] }),
      ]),
    );
    expect(workflow.graph.edges).toEqual([
      { id: 'intake->review', source: 'intake', target: 'review' },
      { id: 'review->notify', source: 'review', target: 'notify' },
    ]);
    expect(workflow.graph.nodes[1]).toEqual({
      id: 'review',
      type: 'approval',
      label: 'review',
    });
    // Unknown tools are dropped rather than failing the run later.
    expect(
      workflow.graph.nodes[2].tools?.map((t) =>
        t.type === 'function' ? t.function.name : '',
      ),
    ).toEqual(['get_time']);
  });
});

describe('WorkflowGeneratorService', () => {
  const generatorWith = (...replies: object[]) => {
    const completeJson = jest.fn<Promise<unknown>, [unknown[], unknown]>();
    for (const value of replies) {
      completeJson.mockResolvedValueOnce({ value, model: 'm', usage: {} });
    }
    const service = new WorkflowGeneratorService(
      { completeJson } as unknown as AgentService,
      new DagService(),
    );
    return { service, completeJson };
  };

  it('returns a valid design as a workflow', async () => {
    const { service } = generatorWith(design([step('a'), step('b', ['a'])]));
    const workflow = await service.generate('Screen job applicants');
    expect(workflow.name).toBe('Hiring screen');
    expect(workflow.graph.nodes).toHaveLength(2);
  });

  it('retries once with the validation errors, then succeeds', async () => {
    const cyclic = design([step('a', ['b']), step('b', ['a'])]);
    const { service, completeJson } = generatorWith(
      cyclic,
      design([step('a'), step('b', ['a'])]),
    );
    await service.generate('Screen job applicants');

    expect(completeJson).toHaveBeenCalledTimes(2);
    const retryMessages = completeJson.mock.calls[1][0] as Array<{
      content: string;
    }>;
    expect(retryMessages.at(-1)?.content).toContain('cycle');
  });

  it('gives up after two invalid designs', async () => {
    const cyclic = design([step('a', ['b']), step('b', ['a'])]);
    const { service } = generatorWith(cyclic, cyclic);
    await expect(service.generate('Screen applicants')).rejects.toBeInstanceOf(
      UnprocessableEntityException,
    );
  });
});

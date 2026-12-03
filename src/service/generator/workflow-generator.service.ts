import {
  Injectable,
  Logger,
  UnprocessableEntityException,
} from '@nestjs/common';
import type OpenAI from 'openai';
import type { WorkflowGraph } from '../../modules/workflow/dto/workflow-graph.dto';
import { AgentService } from '../agent/agent.service';
import { TOOL_REGISTRY } from '../agent/tools';
import { DagService } from '../dag/dag.service';

/** What the model is asked to return. */
export interface GeneratedDesign {
  name: string;
  description: string;
  steps: Array<{
    id: string;
    label: string;
    kind: 'agent' | 'approval';
    prompt: string;
    tools: string[];
    dependsOn: string[];
  }>;
}

export interface GeneratedWorkflow {
  name: string;
  description: string;
  graph: WorkflowGraph;
  /** Example input for a first run, suggested by the model. */
  sampleInput: string;
}

const SYSTEM_PROMPT = `You design workflows for Metagross, a platform that runs teams of LLM agents as a directed acyclic graph.

How Metagross runs a workflow:
- Every step whose dependencies are complete runs immediately, so independent steps run in parallel.
- A step receives the run's input plus the outputs of the steps it depends on.
- "agent" steps are LLMs that follow their prompt.
- "approval" steps pause the run so a person can review the upstream output, then approve (the run continues) or reject (the run stops). Use them before high-stakes or external-facing actions such as sending, publishing, purchasing or decisions about people.

Design rules:
- Use 3 to 8 steps. Prefer parallel branches for independent analysis, then a step that merges them.
- ids are short lowercase slugs (e.g. "risk-review"); labels are 1–3 word role names (e.g. "Risk reviewer").
- Agent prompts are specific, actionable instructions (2–4 sentences) that say what to produce and in what format. The final step should produce a polished deliverable in Markdown.
- Approval steps have an empty prompt and no tools.
- dependsOn lists ids of earlier steps only; the graph must have no cycles.
- Only use tools from this list, and only when clearly useful: TOOLS.
- sampleInput is a realistic one-sentence example of what a user would type to run this workflow.`;

const SCHEMA = {
  name: 'workflow_design',
  schema: {
    type: 'object',
    additionalProperties: false,
    required: ['name', 'description', 'sampleInput', 'steps'],
    properties: {
      name: { type: 'string' },
      description: { type: 'string' },
      sampleInput: { type: 'string' },
      steps: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['id', 'label', 'kind', 'prompt', 'tools', 'dependsOn'],
          properties: {
            id: { type: 'string' },
            label: { type: 'string' },
            kind: { type: 'string', enum: ['agent', 'approval'] },
            prompt: { type: 'string' },
            tools: { type: 'array', items: { type: 'string' } },
            dependsOn: { type: 'array', items: { type: 'string' } },
          },
        },
      },
    },
  },
};

/** Turns a plain-English description of a process into a runnable workflow. */
@Injectable()
export class WorkflowGeneratorService {
  private readonly logger = new Logger(WorkflowGeneratorService.name);

  constructor(
    private readonly agents: AgentService,
    private readonly dag: DagService,
  ) {}

  async generate(request: string): Promise<GeneratedWorkflow> {
    const tools = [...TOOL_REGISTRY.values()]
      .map(
        (t) =>
          `${t.definition.function.name} (${t.definition.function.description})`,
      )
      .join('; ');
    const messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[] = [
      {
        role: 'system',
        content: SYSTEM_PROMPT.replace('TOOLS', tools || 'none'),
      },
      { role: 'user', content: request },
    ];

    // One retry, telling the model exactly what was wrong.
    for (let attempt = 1; attempt <= 2; attempt++) {
      const { value } = await this.agents.completeJson<
        GeneratedDesign & { sampleInput: string }
      >(messages, SCHEMA);
      const workflow = toWorkflow(value);
      const errors = this.dag.validateExecutable(
        workflow.graph,
        new Set(TOOL_REGISTRY.keys()),
      );
      if (!errors.length) return workflow;

      this.logger.warn(`Generated workflow was invalid: ${errors.join('; ')}`);
      messages.push(
        { role: 'assistant', content: JSON.stringify(value) },
        {
          role: 'user',
          content: `That design is invalid: ${errors.join('; ')}. Fix these problems and return the full design again.`,
        },
      );
    }
    throw new UnprocessableEntityException(
      'Couldn’t design a valid workflow from that description. Try adding more detail.',
    );
  }
}

/** Converts the model's step list into a Metagross graph. */
export function toWorkflow(
  design: GeneratedDesign & { sampleInput?: string },
): GeneratedWorkflow {
  return {
    name: design.name.trim().slice(0, 255) || 'Generated workflow',
    description: design.description.trim().slice(0, 1000),
    sampleInput: design.sampleInput?.trim() ?? '',
    graph: {
      nodes: design.steps.map((step) =>
        step.kind === 'approval'
          ? { id: step.id, type: 'approval', label: step.label }
          : {
              id: step.id,
              type: 'agent',
              label: step.label,
              prompt: step.prompt,
              tools: step.tools
                .map((name) => TOOL_REGISTRY.get(name)?.definition)
                .filter((tool) => tool !== undefined),
            },
      ),
      // Unknown dependencies are kept so that validation reports them.
      edges: design.steps.flatMap((step) =>
        step.dependsOn.map((source) => ({
          id: `${source}->${step.id}`,
          source,
          target: step.id,
        })),
      ),
    },
  };
}

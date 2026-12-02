import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import OpenAI from 'openai';
import type { AppConfig } from '../../config/configuration';
import type { WorkflowNode } from '../../modules/workflow/dto/workflow-graph.dto';
import type { TokenUsage } from './pricing';
import { AgentTool, TOOL_REGISTRY } from './tools';

/** The OpenAI account has no credits left; retrying will not help. */
export class OpenAIQuotaExceededError extends Error {
  constructor(
    message = 'OpenAI credits are exhausted. Top up the account and retry the execution.',
  ) {
    super(message);
    this.name = 'OpenAIQuotaExceededError';
  }
}

type ChatMessage = OpenAI.Chat.Completions.ChatCompletionMessageParam;

export interface AgentResult {
  output: string;
  /** Model that produced the answer. */
  model: string;
  /** Summed over every round of the tool-calling loop. */
  usage: TokenUsage;
}

@Injectable()
export class AgentService {
  private readonly logger = new Logger(AgentService.name);
  private readonly openai: OpenAI;
  private readonly settings: AppConfig['openai'] & AppConfig['agent'];

  constructor(config: ConfigService<AppConfig, true>) {
    const openai = config.get('openai', { infer: true });
    this.settings = { ...openai, ...config.get('agent', { infer: true }) };
    this.openai = new OpenAI({ apiKey: openai.apiKey });
  }

  /** Definitions of the tools agents can call. */
  get availableTools(): AgentTool['definition'][] {
    return [...TOOL_REGISTRY.values()].map((tool) => tool.definition);
  }

  /**
   * Runs one agent: sends its prompt and input to the model, executes any
   * tool calls, and loops until the model returns a final answer or the
   * iteration limit is reached.
   */
  async run(node: WorkflowNode, input: string): Promise<AgentResult> {
    const model = node.model || this.settings.defaultModel;
    const usage: TokenUsage = { promptTokens: 0, completionTokens: 0 };
    const tools = (node.tools ?? [])
      .map((tool) =>
        tool.type === 'function'
          ? TOOL_REGISTRY.get(tool.function.name)
          : undefined,
      )
      .filter((tool): tool is AgentTool => tool !== undefined);
    const toolDefinitions = tools.map((tool) => tool.definition);

    const messages: ChatMessage[] = [
      { role: 'system', content: node.prompt ?? '' },
      { role: 'user', content: input },
    ];

    for (let round = 1; ; round++) {
      // On the last round, force a final text answer instead of more tool calls.
      const lastRound = round >= this.settings.maxToolIterations;
      const completion = await this.complete({
        model,
        max_tokens: this.settings.maxTokens,
        messages,
        ...(toolDefinitions.length > 0
          ? {
              tools: toolDefinitions,
              tool_choice: lastRound ? 'none' : 'auto',
            }
          : {}),
      });

      usage.promptTokens += completion.usage?.prompt_tokens ?? 0;
      usage.completionTokens += completion.usage?.completion_tokens ?? 0;

      const message = completion.choices[0]?.message;
      if (!message?.tool_calls?.length) {
        return { output: message?.content ?? '', model, usage };
      }

      messages.push(message);
      for (const call of message.tool_calls) {
        if (call.type !== 'function') continue;
        const result = await this.executeTool(
          call.function.name,
          call.function.arguments,
        );
        this.logger.debug(
          `Agent ${node.id} round ${round}: ${call.function.name}`,
        );
        messages.push({
          role: 'tool',
          tool_call_id: call.id,
          content: JSON.stringify(result),
        });
      }
    }
  }

  /**
   * Tool errors are returned to the model as data rather than thrown, so it
   * can recover (for example, by retrying with different arguments).
   */
  private async executeTool(name: string, rawArgs: string): Promise<unknown> {
    const tool = TOOL_REGISTRY.get(name);
    if (!tool) return { error: `Unknown tool "${name}"` };

    let args: Record<string, unknown>;
    try {
      args = JSON.parse(rawArgs || '{}') as Record<string, unknown>;
    } catch {
      return { error: 'Tool arguments were not valid JSON' };
    }

    try {
      return await tool.execute(args);
    } catch (error) {
      this.logger.warn(`Tool ${name} failed: ${String(error)}`);
      return { error: `Tool "${name}" failed` };
    }
  }

  /**
   * Calls the model with a JSON-schema response format and parses the reply.
   * Used for structured generation, e.g. designing a workflow.
   */
  async completeJson<T>(
    messages: ChatMessage[],
    schema: { name: string; schema: Record<string, unknown> },
  ): Promise<{ value: T; model: string; usage: TokenUsage }> {
    const model = this.settings.defaultModel;
    const completion = await this.complete({
      model,
      messages,
      max_tokens: Math.max(this.settings.maxTokens, 2000),
      response_format: {
        type: 'json_schema',
        json_schema: { ...schema, strict: true },
      },
    });
    const content = completion.choices[0]?.message?.content ?? '';
    return {
      value: JSON.parse(content) as T,
      model,
      usage: {
        promptTokens: completion.usage?.prompt_tokens ?? 0,
        completionTokens: completion.usage?.completion_tokens ?? 0,
      },
    };
  }

  private async complete(
    params: OpenAI.Chat.Completions.ChatCompletionCreateParamsNonStreaming,
  ) {
    try {
      return await this.openai.chat.completions.create(params);
    } catch (error) {
      if (isQuotaError(error)) throw new OpenAIQuotaExceededError();
      throw error;
    }
  }
}

function isQuotaError(error: unknown): boolean {
  if (!(error instanceof OpenAI.APIError) || error.status !== 429) return false;
  return (
    error.code === 'insufficient_quota' || error.type === 'insufficient_quota'
  );
}

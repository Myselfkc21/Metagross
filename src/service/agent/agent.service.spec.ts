import { ConfigService } from '@nestjs/config';
import type { AppConfig } from '../../config/configuration';
import OpenAI from 'openai';
import { AgentService, OpenAIQuotaExceededError } from './agent.service';
import { TOOL_REGISTRY } from './tools';

type Completion = OpenAI.Chat.Completions.ChatCompletion;
type CreateParams =
  OpenAI.Chat.Completions.ChatCompletionCreateParamsNonStreaming;

const reply = (
  message: Partial<Completion['choices'][0]['message']>,
): Completion =>
  ({
    choices: [{ message: { role: 'assistant', content: null, ...message } }],
  }) as Completion;

const toolCall = (name: string, args: string, id = 'call_1') =>
  reply({
    tool_calls: [{ id, type: 'function', function: { name, arguments: args } }],
  });

describe('AgentService', () => {
  let create: jest.Mock<Promise<Completion>, [CreateParams]>;
  let service: AgentService;

  const timeTool = TOOL_REGISTRY.get('get_time')!.definition;

  beforeEach(() => {
    const config = {
      get: (key: string) =>
        key === 'openai'
          ? { apiKey: 'test', defaultModel: 'gpt-test', maxTokens: 100 }
          : { maxToolIterations: 3 },
    };
    service = new AgentService(
      config as unknown as ConfigService<AppConfig, true>,
    );
    create = jest.fn<Promise<Completion>, [CreateParams]>();
    (
      service as unknown as {
        openai: { chat: { completions: { create: typeof create } } };
      }
    ).openai = { chat: { completions: { create } } };
  });

  it('returns the model’s answer when no tools are called', async () => {
    create.mockResolvedValueOnce(reply({ content: 'hello' }));

    await expect(
      service.run({ id: 'a', prompt: 'be nice' }, 'hi'),
    ).resolves.toMatchObject({ output: 'hello', model: 'gpt-test' });

    const params = create.mock.calls[0][0];
    expect(params.model).toBe('gpt-test');
    // No tools on the node: don't send an empty tools array to the API.
    expect(params.tools).toBeUndefined();
  });

  it('uses the node’s model override', async () => {
    create.mockResolvedValueOnce(reply({ content: 'ok' }));
    await service.run({ id: 'a', prompt: 'p', model: 'gpt-mini' }, 'hi');
    expect(create.mock.calls[0][0].model).toBe('gpt-mini');
  });

  it('runs tool calls and feeds results back to the model', async () => {
    create
      .mockResolvedValueOnce(toolCall('get_time', '{"timezone":"UTC"}'))
      .mockResolvedValueOnce(reply({ content: 'It is noon' }));

    const output = await service.run(
      { id: 'a', prompt: 'p', tools: [timeTool] },
      'what time is it?',
    );

    expect(output.output).toBe('It is noon');
    const secondCall = create.mock.calls[1][0];
    const toolMessage = secondCall.messages.at(-1) as {
      role: string;
      content: string;
    };
    expect(toolMessage.role).toBe('tool');
    expect(JSON.parse(toolMessage.content)).toMatchObject({ timezone: 'UTC' });
  });

  it('reports bad tool arguments to the model instead of crashing', async () => {
    create
      .mockResolvedValueOnce(toolCall('get_time', '{not json'))
      .mockResolvedValueOnce(reply({ content: 'sorry' }));

    await expect(
      service.run({ id: 'a', prompt: 'p', tools: [timeTool] }, 'x'),
    ).resolves.toMatchObject({ output: 'sorry' });

    const toolMessage = create.mock.calls[1][0].messages.at(-1) as {
      content: string;
    };
    expect(JSON.parse(toolMessage.content)).toEqual({
      error: 'Tool arguments were not valid JSON',
    });
  });

  it('forces a final answer once the tool-call limit is reached', async () => {
    create
      .mockResolvedValueOnce(toolCall('get_time', '{"timezone":"UTC"}'))
      .mockResolvedValueOnce(toolCall('get_time', '{"timezone":"UTC"}'))
      .mockResolvedValueOnce(reply({ content: 'final' }));

    await expect(
      service.run({ id: 'a', prompt: 'p', tools: [timeTool] }, 'x'),
    ).resolves.toMatchObject({ output: 'final' });

    expect(create).toHaveBeenCalledTimes(3);
    expect(create.mock.calls[2][0].tool_choice).toBe('none');
  });

  it('sums token usage across tool-calling rounds', async () => {
    create
      .mockResolvedValueOnce({
        ...toolCall('get_time', '{"timezone":"UTC"}'),
        usage: { prompt_tokens: 100, completion_tokens: 20 },
      } as Completion)
      .mockResolvedValueOnce({
        ...reply({ content: 'done' }),
        usage: { prompt_tokens: 150, completion_tokens: 40 },
      } as Completion);

    const result = await service.run(
      { id: 'a', prompt: 'p', tools: [timeTool] },
      'x',
    );
    expect(result.usage).toEqual({ promptTokens: 250, completionTokens: 60 });
  });

  it('turns an insufficient-quota error into OpenAIQuotaExceededError', async () => {
    create.mockRejectedValueOnce(
      OpenAI.APIError.generate(
        429,
        { error: { code: 'insufficient_quota', type: 'insufficient_quota' } },
        'quota',
        new Headers(),
      ),
    );

    await expect(
      service.run({ id: 'a', prompt: 'p' }, 'x'),
    ).rejects.toBeInstanceOf(OpenAIQuotaExceededError);
  });
});

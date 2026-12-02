import type OpenAI from 'openai';

/**
 * A tool an agent can call. Add new tools to `TOOL_REGISTRY`; they become
 * available to workflows and are listed by `GET /tools`.
 */
export interface AgentTool {
  definition: OpenAI.Chat.Completions.ChatCompletionFunctionTool;
  execute(args: Record<string, unknown>): Promise<unknown>;
}

const getTime: AgentTool = {
  definition: {
    type: 'function',
    function: {
      name: 'get_time',
      description: 'Get the current time in the given IANA timezone',
      parameters: {
        type: 'object',
        properties: {
          timezone: {
            type: 'string',
            description: 'IANA timezone, e.g. Asia/Tokyo or America/New_York',
          },
        },
        required: ['timezone'],
      },
    },
  },
  execute({ timezone }) {
    try {
      const time = new Date().toLocaleString('en-US', {
        timeZone: String(timezone),
      });
      return Promise.resolve({ timezone, time });
    } catch {
      return Promise.resolve({
        error: `Unknown timezone "${String(timezone)}"`,
      });
    }
  },
};

/**
 * Demo tool with canned data. Swap the body for a real weather API call before
 * relying on it.
 */
const getWeather: AgentTool = {
  definition: {
    type: 'function',
    function: {
      name: 'get_weather',
      description: "Get today's weather for a city (demo data)",
      parameters: {
        type: 'object',
        properties: {
          city: {
            type: 'string',
            description: 'City name, e.g. New York or Tokyo',
          },
        },
        required: ['city'],
      },
    },
  },
  execute({ city }) {
    return Promise.resolve({ city, temperature: 23, unit: 'C', demo: true });
  },
};

export const TOOL_REGISTRY: ReadonlyMap<string, AgentTool> = new Map(
  [getTime, getWeather].map((tool) => [tool.definition.function.name, tool]),
);

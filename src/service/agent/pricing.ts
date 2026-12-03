/**
 * OpenAI list prices in USD per 1M tokens (input, output). Used to estimate
 * the cost of each step. Update this table when prices change; models not
 * listed are tracked by tokens only.
 */
const PRICES: Record<string, { input: number; output: number }> = {
  'gpt-4o': { input: 2.5, output: 10 },
  'gpt-4o-mini': { input: 0.15, output: 0.6 },
  'gpt-4.1': { input: 2, output: 8 },
  'gpt-4.1-mini': { input: 0.4, output: 1.6 },
  'gpt-4.1-nano': { input: 0.1, output: 0.4 },
  'o4-mini': { input: 1.1, output: 4.4 },
};

export interface TokenUsage {
  promptTokens: number;
  completionTokens: number;
}

/**
 * Estimated cost in USD, or null if the model's price is unknown. Dated
 * snapshots such as "gpt-4o-2024-08-06" are priced as their base model.
 */
export function estimateCost(model: string, usage: TokenUsage): number | null {
  const base = Object.keys(PRICES)
    .sort((a, b) => b.length - a.length)
    .find((name) => model === name || model.startsWith(`${name}-`));
  if (!base) return null;
  const price = PRICES[base];
  const cost =
    (usage.promptTokens * price.input + usage.completionTokens * price.output) /
    1_000_000;
  return Math.round(cost * 1e6) / 1e6;
}

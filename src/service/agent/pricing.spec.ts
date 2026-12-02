import { estimateCost } from './pricing';

describe('estimateCost', () => {
  it('prices input and output tokens separately', () => {
    // 1,000 in × $2.50/M + 500 out × $10/M = $0.0025 + $0.005
    expect(
      estimateCost('gpt-4o', { promptTokens: 1000, completionTokens: 500 }),
    ).toBe(0.0075);
  });

  it('prices dated snapshots as their base model, not a shorter prefix', () => {
    const usage = { promptTokens: 1_000_000, completionTokens: 0 };
    expect(estimateCost('gpt-4o-mini-2024-07-18', usage)).toBe(0.15);
    expect(estimateCost('gpt-4o-2024-08-06', usage)).toBe(2.5);
  });

  it('returns null for unknown models', () => {
    expect(
      estimateCost('some-new-model', { promptTokens: 1, completionTokens: 1 }),
    ).toBeNull();
  });
});

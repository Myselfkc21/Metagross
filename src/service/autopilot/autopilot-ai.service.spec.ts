import type { AgentService } from '../agent/agent.service';
import { AutopilotAiService } from './autopilot-ai.service';

describe('AutopilotAiService.judge', () => {
  const reply = {
    scoreA: 3,
    scoreB: 9,
    reasoning: 'Output B fixes the tone; Output A does not. A clear win.',
  };
  const ai = (completeJson: jest.Mock) =>
    new AutopilotAiService({ completeJson } as unknown as AgentService);

  it('maps A/B back to original and revised when shown in order', async () => {
    const completeJson = jest.fn().mockResolvedValue({ value: reply });
    const result = await ai(completeJson).judge(
      'in',
      'bad tone',
      'OLD',
      'NEW',
      () => 0.9,
    );

    const prompt = (
      completeJson.mock.calls[0][0] as Array<{ content: string }>
    )[1].content;
    expect(prompt.indexOf('OLD')).toBeLessThan(prompt.indexOf('NEW'));
    expect(result).toMatchObject({ scoreBefore: 3, scoreAfter: 9 });
    expect(result.reasoning).toBe(
      'The revised version fixes the tone; the original does not. A clear win.',
    );
  });

  it('undoes the swap when the revised output was shown first', async () => {
    const completeJson = jest.fn().mockResolvedValue({ value: reply });
    const result = await ai(completeJson).judge(
      'in',
      'bad tone',
      'OLD',
      'NEW',
      () => 0.1,
    );

    const prompt = (
      completeJson.mock.calls[0][0] as Array<{ content: string }>
    )[1].content;
    expect(prompt.indexOf('NEW')).toBeLessThan(prompt.indexOf('OLD'));
    expect(result).toMatchObject({ scoreBefore: 9, scoreAfter: 3 });
    expect(result.reasoning).toBe(
      'The original fixes the tone; the revised version does not. A clear win.',
    );
  });

  it('clamps scores to 1–10', async () => {
    const completeJson = jest
      .fn()
      .mockResolvedValue({ value: { scoreA: 0, scoreB: 14, reasoning: '' } });
    const result = await ai(completeJson).judge('in', 'f', 'a', 'b', () => 0.9);
    expect(result).toMatchObject({ scoreBefore: 1, scoreAfter: 10 });
  });
});

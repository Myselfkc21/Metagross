import { Injectable } from '@nestjs/common';
import { AgentService } from '../agent/agent.service';
import { truncate } from './autopilot.logic';

export interface Diagnosis {
  rootCause: string;
  summary: string;
  changes: Array<{ nodeId: string; newPrompt: string; rationale: string }>;
}

export interface Judgement {
  scoreBefore: number;
  scoreAfter: number;
  reasoning: string;
}

const DIAGNOSE_PROMPT = `You are Autopilot, an expert at debugging multi-agent LLM workflows.

You will get a workflow (its steps, their instructions and how they connect) and one or more runs that a person judged unsatisfactory, with their feedback and every step's output.

1. Find the root cause: the earliest step whose output introduced the problem, not the steps that merely passed it along. Quote or paraphrase the evidence from its output.
2. Fix it by rewriting the instructions of at most two agent steps. Each newPrompt must be a complete replacement that keeps everything the step already did well and adds specific, testable guidance that addresses the feedback. Never edit approval steps.
3. Write a one-sentence summary of the fix for a non-technical manager.

Use the step ids shown in square brackets for nodeId.`;

const DIAGNOSIS_SCHEMA = {
  name: 'diagnosis',
  schema: {
    type: 'object',
    additionalProperties: false,
    required: ['rootCause', 'summary', 'changes'],
    properties: {
      rootCause: { type: 'string' },
      summary: { type: 'string' },
      changes: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['nodeId', 'newPrompt', 'rationale'],
          properties: {
            nodeId: { type: 'string' },
            newPrompt: { type: 'string' },
            rationale: { type: 'string' },
          },
        },
      },
    },
  },
};

const JUDGE_PROMPT = `You are an impartial evaluator. A person was unhappy with an AI workflow's output and explained why. You will see two outputs for the same input, labelled A and B, in no particular order.

Score each from 1 to 10 on how well it fulfils the request AND resolves the person's complaint. Judge substance, not length or style. Then explain the difference in two or three sentences. Always refer to them as "Output A" and "Output B".`;

const JUDGE_SCHEMA = {
  name: 'judge_verdict',
  schema: {
    type: 'object',
    additionalProperties: false,
    required: ['scoreA', 'scoreB', 'reasoning'],
    properties: {
      scoreA: { type: 'integer' },
      scoreB: { type: 'integer' },
      reasoning: { type: 'string' },
    },
  },
};

const clampScore = (n: number) => Math.min(10, Math.max(1, Math.round(n)));

/** The model calls behind Autopilot. */
@Injectable()
export class AutopilotAiService {
  constructor(private readonly agents: AgentService) {}

  async diagnose(workflow: string, runs: string[]): Promise<Diagnosis> {
    const { value } = await this.agents.completeJson<Diagnosis>(
      [
        { role: 'system', content: DIAGNOSE_PROMPT },
        {
          role: 'user',
          content: `## Workflow\n\n${workflow}\n\n## Runs the person was unhappy with\n\n${runs.join('\n\n---\n\n')}`,
        },
      ],
      DIAGNOSIS_SCHEMA,
    );
    return value;
  }

  /**
   * Compares the original and revised outputs. They are shown in random
   * order, because LLM judges tend to favour whichever answer comes first.
   */
  async judge(
    input: string,
    feedback: string,
    before: string,
    after: string,
    random: () => number = Math.random,
  ): Promise<Judgement> {
    const swap = random() < 0.5;
    const [a, b] = swap ? [after, before] : [before, after];
    const { value } = await this.agents.completeJson<{
      scoreA: number;
      scoreB: number;
      reasoning: string;
    }>(
      [
        { role: 'system', content: JUDGE_PROMPT },
        {
          role: 'user',
          content: `Request: ${input}\n\nThe person's complaint: ${feedback}\n\n## Output A\n\n${truncate(a)}\n\n## Output B\n\n${truncate(b)}`,
        },
      ],
      JUDGE_SCHEMA,
    );
    const [scoreBefore, scoreAfter] = swap
      ? [value.scoreB, value.scoreA]
      : [value.scoreA, value.scoreB];
    // Translate A/B back so the explanation reads naturally in the UI.
    const reasoning = value.reasoning
      .replace(/\bOutput A\b/g, swap ? '§NEW§' : '§OLD§')
      .replace(/\bOutput B\b/g, swap ? '§OLD§' : '§NEW§')
      .replace(/§OLD§/g, 'the original')
      .replace(/§NEW§/g, 'the revised version')
      // Capitalise where a replacement starts a sentence.
      .replace(
        /(^|[.!?]\s+)(the (?:original|revised version))/g,
        (_m, start: string, phrase: string) =>
          start + phrase[0].toUpperCase() + phrase.slice(1),
      );
    return {
      scoreBefore: clampScore(scoreBefore),
      scoreAfter: clampScore(scoreAfter),
      reasoning,
    };
  }
}

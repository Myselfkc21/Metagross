import type { WorkflowGraph } from '../workflow/dto/workflow-graph.dto';

export interface WorkflowTemplate {
  id: string;
  name: string;
  description: string;
  /** Suggested input for a first run. */
  sampleInput: string;
  graph: WorkflowGraph;
}

const edge = (source: string, target: string) => ({
  id: `${source}->${target}`,
  source,
  target,
});

/** Starting points offered when creating a workflow, and seeded for new accounts. */
export const TEMPLATES: WorkflowTemplate[] = [
  {
    id: 'research-brief',
    name: 'Research brief',
    description:
      'Plan, research and critique in parallel, then merge into one brief.',
    sampleInput: 'A 3-day trip to Tokyo in early April on a mid-range budget',
    graph: {
      nodes: [
        {
          id: 'plan',
          type: 'agent',
          label: 'Planner',
          prompt:
            'Break the user’s request into 3–5 focused research questions. Return them as a numbered list.',
        },
        {
          id: 'research',
          type: 'agent',
          label: 'Researcher',
          prompt:
            'Answer each research question thoroughly and concretely. Note any assumptions you make.',
        },
        {
          id: 'critique',
          type: 'agent',
          label: 'Critic',
          prompt:
            'Identify risks, gaps and counter-arguments the plan does not address. Be specific and brief.',
        },
        {
          id: 'brief',
          type: 'agent',
          label: 'Writer',
          prompt:
            'Combine the research and the critique into a clear brief in Markdown: summary, key findings, risks, recommendation.',
        },
      ],
      edges: [
        edge('plan', 'research'),
        edge('plan', 'critique'),
        edge('research', 'brief'),
        edge('critique', 'brief'),
      ],
    },
  },
  {
    id: 'vendor-risk',
    name: 'Vendor risk assessment',
    description:
      'Assess a supplier’s security, financial and compliance risk in parallel, then route the recommendation to a procurement manager for sign-off.',
    sampleInput:
      'Acme Cloud Storage, a mid-sized SaaS vendor that would store our customer support transcripts',
    graph: {
      nodes: [
        {
          id: 'profile',
          type: 'agent',
          label: 'Vendor profiler',
          prompt:
            'Summarise what is known about the vendor: services, size, data they would handle, and integration points. Flag unknowns.',
        },
        {
          id: 'security',
          type: 'agent',
          label: 'Security analyst',
          prompt:
            'Assess information-security risk: data sensitivity, likely certifications (SOC 2, ISO 27001), access controls and breach exposure. Rate Low/Medium/High with reasons.',
        },
        {
          id: 'financial',
          type: 'agent',
          label: 'Financial analyst',
          prompt:
            'Assess financial and continuity risk: vendor stability, lock-in, pricing exposure and exit costs. Rate Low/Medium/High with reasons.',
        },
        {
          id: 'compliance',
          type: 'agent',
          label: 'Compliance reviewer',
          prompt:
            'Assess regulatory and contractual risk (GDPR, data residency, subprocessors, SLAs). List the clauses the contract must include.',
        },
        {
          id: 'recommend',
          type: 'agent',
          label: 'Risk summary',
          prompt:
            'Combine the assessments into a one-page vendor risk report in Markdown: overall rating, a table of risks by area, required mitigations, and an approve / approve-with-conditions / reject recommendation.',
        },
        { id: 'signoff', type: 'approval', label: 'Procurement sign-off' },
        {
          id: 'memo',
          type: 'agent',
          label: 'Decision memo',
          prompt:
            'Write a short decision memo to stakeholders announcing the procurement decision, the conditions attached, and next steps. Include the reviewer’s note if there is one.',
        },
      ],
      edges: [
        edge('profile', 'security'),
        edge('profile', 'financial'),
        edge('profile', 'compliance'),
        edge('security', 'recommend'),
        edge('financial', 'recommend'),
        edge('compliance', 'recommend'),
        edge('recommend', 'signoff'),
        edge('signoff', 'memo'),
      ],
    },
  },
  {
    id: 'reviewed-content',
    name: 'Content with approval',
    description:
      'Draft a piece of content and pause for a human to approve it before polishing.',
    sampleInput: 'Announce our product launch to developers',
    graph: {
      nodes: [
        {
          id: 'draft',
          type: 'agent',
          label: 'Drafter',
          prompt:
            'Write a first draft for the user’s request. Aim for a clear structure and a confident tone.',
        },
        { id: 'review', type: 'approval', label: 'Editor review' },
        {
          id: 'polish',
          type: 'agent',
          label: 'Polisher',
          prompt:
            'Polish the approved draft: tighten the wording, fix grammar, and apply any reviewer notes.',
        },
      ],
      edges: [edge('draft', 'review'), edge('review', 'polish')],
    },
  },
];

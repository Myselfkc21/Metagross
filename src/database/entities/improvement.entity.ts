import {
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import type { WorkflowGraph } from '../../modules/workflow/dto/workflow-graph.dto';
import { Workflow } from './workflow.entity';

export enum ImprovementStatus {
  /** Reading the failing runs and proposing a fix. */
  Diagnosing = 'diagnosing',
  /** Replaying the failing inputs with the proposed fix. */
  Testing = 'testing',
  /** Comparing old and new outputs. */
  Judging = 'judging',
  /** Evidence is in; waiting for the user to apply or dismiss. */
  Ready = 'ready',
  Applied = 'applied',
  Dismissed = 'dismissed',
  Failed = 'failed',
}

/** A run that went wrong, and what the person said about it. */
export interface ImprovementCase {
  executionId: number;
  input: string;
  feedback: string;
}

/** A proposed change to one agent's instructions. */
export interface PromptChange {
  nodeId: string;
  label: string;
  before: string;
  after: string;
  rationale: string;
}

/** The outcome of replaying one case with the proposed fix. */
export interface CaseResult {
  executionId: number;
  trialExecutionId: number;
  /** Set once the trial has finished and been judged. */
  verdict?: 'improved' | 'worse' | 'same' | 'error';
  scoreBefore?: number;
  scoreAfter?: number;
  reasoning?: string;
  costBefore?: number | null;
  costAfter?: number | null;
}

@Entity('improvement')
export class Improvement {
  @PrimaryGeneratedColumn()
  id: number;

  @Column()
  user_id: number;

  @Column()
  workflow_id: number;

  @Column({ type: 'varchar' })
  status: ImprovementStatus;

  /** Which step was responsible, and why. */
  @Column({ type: 'text', nullable: true })
  root_cause: string | null;

  /** One-line description of the fix. */
  @Column({ type: 'text', nullable: true })
  summary: string | null;

  @Column({ type: 'json', nullable: true })
  changes: PromptChange[] | null;

  /** The workflow graph the diagnosis was based on. */
  @Column({ type: 'json' })
  base_graph: WorkflowGraph;

  @Column({ type: 'json', nullable: true })
  proposed_graph: WorkflowGraph | null;

  @Column({ type: 'json' })
  cases: ImprovementCase[];

  @Column({ type: 'json', nullable: true })
  results: CaseResult[] | null;

  @Column({ type: 'text', nullable: true })
  error: string | null;

  @Column({ type: 'timestamp', nullable: true })
  applied_at: Date | null;

  @CreateDateColumn({ type: 'timestamp' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamp' })
  updated_at: Date;

  @ManyToOne(() => Workflow, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workflow_id' })
  workflow?: Workflow;
}

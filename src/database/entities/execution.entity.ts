import {
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { ExecutionStatus } from '../../common/status';
import type { WorkflowGraph } from '../../modules/workflow/dto/workflow-graph.dto';
import { decimalTransformer } from './decimal.transformer';
import { Workflow } from './workflow.entity';

@Entity('execution')
export class Execution {
  @PrimaryGeneratedColumn()
  id: number;

  @Column()
  workflow_id: number;

  /** Who started the run (the workflow's owner). */
  @Column()
  user_id: number;

  /** `run` for normal runs; `trial` for Autopilot's sandboxed replays. */
  @Column({ type: 'varchar', default: 'run' })
  kind: 'run' | 'trial';

  /** The Autopilot improvement a trial run belongs to. */
  @Column({ type: 'int', nullable: true })
  improvement_id: number | null;

  @Column({ type: 'text' })
  input: string;

  /**
   * Snapshot of the graph this run executed, so history stays accurate after
   * the workflow is edited. Null for runs created before snapshots existed.
   */
  @Column({ type: 'json', nullable: true })
  graph: WorkflowGraph | null;

  @Column({ type: 'varchar' })
  status: ExecutionStatus;

  /** Tokens and cost summed over every step, updated as steps finish. */
  @Column({ type: 'int', default: 0 })
  prompt_tokens: number;

  @Column({ type: 'int', default: 0 })
  completion_tokens: number;

  /** Null until a step with a known price has finished. */
  @Column({
    type: 'decimal',
    precision: 12,
    scale: 6,
    nullable: true,
    transformer: decimalTransformer,
  })
  cost_usd: number | null;

  /** Why the execution failed or was cancelled. */
  @Column({ type: 'text', nullable: true })
  error: string | null;

  /** User's verdict on the result: 1 (good) or -1 (bad). */
  @Column({ type: 'tinyint', nullable: true })
  rating: 1 | -1 | null;

  /** What the user said was wrong (or right) with the result. */
  @Column({ type: 'text', nullable: true })
  feedback: string | null;

  @Column({ type: 'timestamp', nullable: true })
  start_time: Date | null;

  @Column({ type: 'timestamp', nullable: true })
  end_time: Date | null;

  @CreateDateColumn({ type: 'timestamp' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamp' })
  updated_at: Date;

  @ManyToOne(() => Workflow, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workflow_id' })
  workflow?: Workflow;
}

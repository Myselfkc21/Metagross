import {
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { AgentStatus } from '../../common/status';
import { decimalTransformer } from './decimal.transformer';
import { Execution } from './execution.entity';

/** The run of a single node (agent) within an execution. */
@Entity('agent_execution')
export class AgentExecution {
  @PrimaryGeneratedColumn()
  id: number;

  @Column()
  execution_id: number;

  /** Id of the node in the workflow graph. */
  @Column()
  agent_id: string;

  /** `agent` or `approval`, copied from the node when the run starts. */
  @Column({ type: 'varchar', default: 'agent' })
  kind: 'agent' | 'approval';

  /** The agent's final answer, or an error message if it failed. */
  @Column({ type: 'text', nullable: true })
  output: string | null;

  @Column({ type: 'varchar' })
  status: AgentStatus;

  /** Model that ran the step; null for approval steps. */
  @Column({ type: 'varchar', nullable: true })
  model: string | null;

  @Column({ type: 'int', default: 0 })
  prompt_tokens: number;

  @Column({ type: 'int', default: 0 })
  completion_tokens: number;

  /** Null when the model's price is unknown or the step used no model. */
  @Column({
    type: 'decimal',
    precision: 12,
    scale: 6,
    nullable: true,
    transformer: decimalTransformer,
  })
  cost_usd: number | null;

  @Column({ type: 'timestamp', nullable: true })
  start_time: Date | null;

  @Column({ type: 'timestamp', nullable: true })
  end_time: Date | null;

  @CreateDateColumn({ type: 'timestamp' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamp' })
  updated_at: Date;

  @ManyToOne(() => Execution, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'execution_id' })
  execution?: Execution;
}

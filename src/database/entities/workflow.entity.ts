import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import type { WorkflowGraph } from '../../modules/workflow/dto/workflow-graph.dto';

@Entity('workflow')
export class Workflow {
  @PrimaryGeneratedColumn()
  id: number;

  /** Owner. Workflows are private to the user who created them. */
  @Column()
  user_id: number;

  @Column()
  name: string;

  @Column({ type: 'text', nullable: true })
  description: string | null;

  @Column('json')
  graph: WorkflowGraph;

  @CreateDateColumn({ type: 'timestamp' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamp' })
  updated_at: Date;
}

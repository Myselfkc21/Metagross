import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
} from 'typeorm';

@Entity('user')
export class User {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ unique: true })
  email: string;

  @Column()
  name: string;

  @Column({ type: 'varchar', nullable: true })
  avatar_url: string | null;

  /** Google's stable account id (`sub` claim); null for the demo account. */
  @Column({ type: 'varchar', unique: true, nullable: true })
  google_sub: string | null;

  /** The shared demo account that visitors can use without signing in. */
  @Column({ default: false })
  is_demo: boolean;

  @Column({ type: 'timestamp', nullable: true })
  last_login_at: Date | null;

  @CreateDateColumn({ type: 'timestamp' })
  created_at: Date;
}

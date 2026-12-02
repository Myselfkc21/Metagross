import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Workflow } from '../../database/entities/workflow.entity';
import { TEMPLATES, type WorkflowTemplate } from './templates';

@Injectable()
export class TemplatesService {
  constructor(
    @InjectRepository(Workflow)
    private readonly workflows: Repository<Workflow>,
  ) {}

  list(): WorkflowTemplate[] {
    return TEMPLATES;
  }

  /**
   * Gives an account one workflow per template so it has something to run.
   * Templates already present (matched by name) are skipped, so this also
   * restores samples someone deleted from the shared demo account.
   */
  async seedStarterWorkflows(userId: number): Promise<void> {
    const existing = new Set(
      (
        await this.workflows.find({
          where: { user_id: userId },
          select: { name: true },
        })
      ).map((w) => w.name),
    );
    const missing = TEMPLATES.filter((t) => !existing.has(t.name));
    if (!missing.length) return;
    await this.workflows.save(
      missing.map((template) =>
        this.workflows.create({
          user_id: userId,
          name: template.name,
          description: template.description,
          graph: template.graph,
        }),
      ),
    );
  }
}

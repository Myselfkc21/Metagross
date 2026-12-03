import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import {
  PaginationQueryDto,
  paginate,
  toSkipTake,
} from '../../common/pagination';
import { Workflow } from '../../database/entities/workflow.entity';
import { DagService } from '../../service/dag/dag.service';
import { CreateWorkflowDto } from './dto/create-workflow.dto';
import { UpdateWorkflowDto } from './dto/update-workflow.dto';
import { WorkflowGraph } from './dto/workflow-graph.dto';

const EMPTY_GRAPH: WorkflowGraph = { nodes: [], edges: [] };

@Injectable()
export class WorkflowService {
  constructor(
    @InjectRepository(Workflow)
    private readonly workflows: Repository<Workflow>,
    private readonly dagService: DagService,
  ) {}

  async create(
    userId: number,
    { name, description, graph }: CreateWorkflowDto,
  ): Promise<Workflow> {
    const workflow = this.workflows.create({
      user_id: userId,
      name,
      description: description ?? null,
      graph: this.validated(graph ?? EMPTY_GRAPH),
    });
    return this.workflows.save(workflow);
  }

  /** A workflow owned by `userId`; anyone else's is reported as not found. */
  async findOne(userId: number, id: number): Promise<Workflow> {
    const workflow = await this.workflows.findOneBy({ id, user_id: userId });
    if (!workflow) throw new NotFoundException(`Workflow ${id} not found`);
    return workflow;
  }

  async findAll(userId: number, query: PaginationQueryDto) {
    const [items, total] = await this.workflows.findAndCount({
      where: { user_id: userId },
      ...toSkipTake(query),
      order: { id: 'DESC' },
    });
    return paginate(items, total, query);
  }

  async update(
    userId: number,
    id: number,
    { name, description, graph }: UpdateWorkflowDto,
  ) {
    const workflow = await this.findOne(userId, id);
    if (name !== undefined) workflow.name = name;
    if (description !== undefined) workflow.description = description;
    if (graph !== undefined) workflow.graph = this.validated(graph);
    return this.workflows.save(workflow);
  }

  async remove(userId: number, id: number): Promise<void> {
    const { affected } = await this.workflows.delete({ id, user_id: userId });
    if (!affected) throw new NotFoundException(`Workflow ${id} not found`);
  }

  /** Validates a graph without saving it (used by the AI generator). */
  validate(graph: WorkflowGraph): string[] {
    return this.dagService.validateStructure(graph);
  }

  private validated(graph: WorkflowGraph): WorkflowGraph {
    const errors = this.dagService.validateStructure(graph);
    if (errors.length > 0) {
      throw new BadRequestException({ message: errors });
    }
    return graph;
  }
}

import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { PaginationQueryDto } from '../../common/pagination';
import { CurrentUser, type AuthUser } from '../auth/auth.decorators';
import { ResponseMessage } from '../../common/response';
import { WorkflowGeneratorService } from '../../service/generator/workflow-generator.service';
import { QuotaService } from '../auth/quota.service';
import { CreateWorkflowDto } from './dto/create-workflow.dto';
import { GenerateWorkflowDto } from './dto/generate-workflow.dto';
import { UpdateWorkflowDto } from './dto/update-workflow.dto';
import { WorkflowService } from './workflow.service';

@ApiTags('Workflows')
@ApiBearerAuth()
@Controller('workflow')
export class WorkflowController {
  constructor(
    private readonly workflowService: WorkflowService,
    private readonly generator: WorkflowGeneratorService,
    private readonly quota: QuotaService,
  ) {}

  @Post()
  @ApiOperation({
    summary: 'Create a workflow',
    description:
      'The graph must be a DAG: unique node ids, edges between existing nodes, no cycles.',
  })
  @ResponseMessage('Workflow created successfully')
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateWorkflowDto) {
    return this.workflowService.create(user.id, dto);
  }

  @Post('generate')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Design a workflow from a plain-English description',
    description:
      'Returns a validated draft (name, description, graph and a sample input). It is not saved; create it with `POST /workflow`. Uses one unit of the daily quota.',
  })
  @ResponseMessage('Workflow designed')
  async generate(
    @CurrentUser() user: AuthUser,
    @Body() dto: GenerateWorkflowDto,
  ) {
    await this.quota.consume(user);
    try {
      return await this.generator.generate(dto.description);
    } catch (error) {
      await this.quota.refund(user);
      throw error;
    }
  }

  @Get()
  @ApiOperation({ summary: 'List workflows, newest first' })
  @ResponseMessage('Workflows fetched successfully')
  findAll(@CurrentUser() user: AuthUser, @Query() query: PaginationQueryDto) {
    return this.workflowService.findAll(user.id, query);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get a workflow' })
  @ResponseMessage('Workflow fetched successfully')
  findOne(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.workflowService.findOne(user.id, id);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update a workflow’s name and/or graph' })
  @ResponseMessage('Workflow updated successfully')
  update(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateWorkflowDto,
  ) {
    return this.workflowService.update(user.id, id, dto);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Delete a workflow and its executions' })
  @ResponseMessage('Workflow deleted successfully')
  async remove(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseIntPipe) id: number,
  ) {
    await this.workflowService.remove(user.id, id);
    return null;
  }
}

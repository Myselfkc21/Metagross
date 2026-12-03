import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ResponseMessage } from '../../common/response';
import { CurrentUser, type AuthUser } from '../auth/auth.decorators';
import { ApprovalDecisionDto } from './dto/approval-decision.dto';
import { CreateExecutionDto } from './dto/create-execution.dto';
import { ExecutionQueryDto } from './dto/execution-query.dto';
import { FeedbackDto } from './dto/feedback.dto';
import { ExecutionService } from './execution.service';

@ApiTags('Executions')
@ApiBearerAuth()
@Controller('execution')
export class ExecutionController {
  constructor(private readonly executionService: ExecutionService) {}

  @Post('execute')
  @ApiOperation({
    summary: 'Run a workflow',
    description:
      'Validates the workflow, starts it, and returns immediately. Follow progress via `GET /stream/:executionId`.',
  })
  @ResponseMessage('Execution started')
  execute(@CurrentUser() user: AuthUser, @Body() dto: CreateExecutionDto) {
    return this.executionService.create(user, dto);
  }

  @Get()
  @ApiOperation({
    summary: 'List executions, newest first',
    description: 'Filter by `workflowId` and/or `status`.',
  })
  @ResponseMessage('Executions fetched successfully')
  findAll(@CurrentUser() user: AuthUser, @Query() query: ExecutionQueryDto) {
    return this.executionService.findAll(user.id, query);
  }

  @Get(':executionId')
  @ApiOperation({ summary: 'Get an execution with the status of every step' })
  @ResponseMessage('Execution fetched successfully')
  findOne(
    @CurrentUser() user: AuthUser,
    @Param('executionId', ParseIntPipe) executionId: number,
  ) {
    return this.executionService.findOne(user.id, executionId);
  }

  @Post(':executionId/approvals/:agentId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Approve or reject a step waiting for approval',
    description:
      'Approving resumes the workflow; rejecting cancels it. Returns 409 if the step is not waiting for a decision.',
  })
  @ResponseMessage('Decision recorded')
  decide(
    @CurrentUser() user: AuthUser,
    @Param('executionId', ParseIntPipe) executionId: number,
    @Param('agentId') agentId: string,
    @Body() dto: ApprovalDecisionDto,
  ) {
    return this.executionService.decide(user.id, executionId, agentId, dto);
  }

  @Post(':executionId/feedback')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Rate a run’s result',
    description:
      'Thumbs up or down with an optional comment. Negative feedback can be handed to Autopilot to diagnose and fix the workflow.',
  })
  @ResponseMessage('Feedback saved')
  feedback(
    @CurrentUser() user: AuthUser,
    @Param('executionId', ParseIntPipe) executionId: number,
    @Body() dto: FeedbackDto,
  ) {
    return this.executionService.rate(user.id, executionId, dto);
  }

  @Post(':executionId/cancel')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Cancel a running execution',
    description:
      'Steps already running finish, but nothing new starts. Returns 409 if the execution has already finished.',
  })
  @ResponseMessage('Execution cancelled')
  cancel(
    @CurrentUser() user: AuthUser,
    @Param('executionId', ParseIntPipe) executionId: number,
  ) {
    return this.executionService.cancel(user.id, executionId);
  }
}

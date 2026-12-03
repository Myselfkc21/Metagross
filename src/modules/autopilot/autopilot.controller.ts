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
import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsPositive } from 'class-validator';
import { ResponseMessage } from '../../common/response';
import { CurrentUser, type AuthUser } from '../auth/auth.decorators';
import { AutopilotService } from './autopilot.service';
import { CreateImprovementDto } from './dto/create-improvement.dto';

class ImprovementQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @IsPositive()
  workflowId?: number;
}

@ApiTags('Autopilot')
@ApiBearerAuth()
@Controller('improvements')
export class AutopilotController {
  constructor(private readonly autopilot: AutopilotService) {}

  @Post()
  @ApiOperation({
    summary: 'Ask Autopilot to fix a workflow from feedback',
    description:
      'Diagnoses the runs people were unhappy with, proposes new instructions for the responsible step, and replays the failing inputs to test the fix. Poll the improvement for progress.',
  })
  @ResponseMessage('Autopilot is on it')
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateImprovementDto) {
    return this.autopilot.create(user, dto);
  }

  @Get()
  @ApiOperation({ summary: 'List improvements, newest first' })
  @ResponseMessage('Improvements fetched successfully')
  list(@CurrentUser() user: AuthUser, @Query() query: ImprovementQueryDto) {
    return this.autopilot.list(user.id, query.workflowId);
  }

  @Get(':id')
  @ApiOperation({
    summary: 'Get an improvement with its diagnosis and evidence',
  })
  @ResponseMessage('Improvement fetched successfully')
  findOne(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.autopilot.findOne(user.id, id);
  }

  @Post(':id/apply')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Apply the tested change to the workflow' })
  @ResponseMessage('Improvement applied')
  apply(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number) {
    return this.autopilot.apply(user.id, id);
  }

  @Post(':id/revert')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Undo an applied improvement' })
  @ResponseMessage('Improvement reverted')
  revert(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number) {
    return this.autopilot.revert(user.id, id);
  }

  @Post(':id/dismiss')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Dismiss a proposed improvement' })
  @ResponseMessage('Improvement dismissed')
  dismiss(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.autopilot.dismiss(user.id, id);
  }
}

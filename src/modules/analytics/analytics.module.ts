import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AgentExecution } from '../../database/entities/agent-execution.entity';
import { Execution } from '../../database/entities/execution.entity';
import { Workflow } from '../../database/entities/workflow.entity';
import { AnalyticsController } from './analytics.controller';
import { AnalyticsService } from './analytics.service';

@Module({
  imports: [TypeOrmModule.forFeature([Workflow, Execution, AgentExecution])],
  controllers: [AnalyticsController],
  providers: [AnalyticsService],
})
export class AnalyticsModule {}

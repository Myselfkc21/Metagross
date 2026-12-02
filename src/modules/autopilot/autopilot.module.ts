import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AgentExecution } from '../../database/entities/agent-execution.entity';
import { Execution } from '../../database/entities/execution.entity';
import { Improvement } from '../../database/entities/improvement.entity';
import { AgentModule } from '../../service/agent/agent.module';
import { AutopilotAiService } from '../../service/autopilot/autopilot-ai.service';
import { ExecutionModule } from '../execution/execution.module';
import { WorkflowModule } from '../workflow/workflow.module';
import { AutopilotController } from './autopilot.controller';
import { AutopilotService } from './autopilot.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([Improvement, Execution, AgentExecution]),
    AgentModule,
    ExecutionModule,
    WorkflowModule,
  ],
  controllers: [AutopilotController],
  providers: [AutopilotService, AutopilotAiService],
})
export class AutopilotModule {}

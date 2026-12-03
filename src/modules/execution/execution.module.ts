import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AgentExecution } from '../../database/entities/agent-execution.entity';
import { Execution } from '../../database/entities/execution.entity';
import { AgentModule } from '../../service/agent/agent.module';
import { DagModule } from '../../service/dag/dag.module';
import { OrchestratorModule } from '../../service/orchestrator/orchestrator.module';
import { WorkflowModule } from '../workflow/workflow.module';
import { ExecutionController } from './execution.controller';
import { ExecutionService } from './execution.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([Execution, AgentExecution]),
    WorkflowModule,
    DagModule,
    OrchestratorModule,
    AgentModule,
  ],
  controllers: [ExecutionController],
  providers: [ExecutionService],
  exports: [ExecutionService],
})
export class ExecutionModule {}

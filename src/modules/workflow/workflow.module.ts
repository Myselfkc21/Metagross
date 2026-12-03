import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Workflow } from '../../database/entities/workflow.entity';
import { AgentModule } from '../../service/agent/agent.module';
import { DagModule } from '../../service/dag/dag.module';
import { WorkflowGeneratorService } from '../../service/generator/workflow-generator.service';
import { WorkflowController } from './workflow.controller';
import { WorkflowService } from './workflow.service';

@Module({
  imports: [TypeOrmModule.forFeature([Workflow]), DagModule, AgentModule],
  controllers: [WorkflowController],
  providers: [WorkflowService, WorkflowGeneratorService],
  exports: [WorkflowService],
})
export class WorkflowModule {}

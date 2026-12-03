import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AgentExecution } from '../../database/entities/agent-execution.entity';
import { Execution } from '../../database/entities/execution.entity';
import { AGENT_QUEUE } from '../../redis/redis.constants';
import { DagModule } from '../dag/dag.module';
import { OrchestratorService } from './orchestrator.service';

@Module({
  imports: [
    DagModule,
    BullModule.registerQueue({ name: AGENT_QUEUE }),
    TypeOrmModule.forFeature([Execution, AgentExecution]),
  ],
  providers: [OrchestratorService],
  exports: [OrchestratorService],
})
export class OrchestratorModule {}

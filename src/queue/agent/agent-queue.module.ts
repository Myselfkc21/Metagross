import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { AGENT_QUEUE } from '../../redis/redis.constants';
import { AgentModule } from '../../service/agent/agent.module';
import { OrchestratorModule } from '../../service/orchestrator/orchestrator.module';
import { AgentProcessor } from './agent.processor';

@Module({
  imports: [
    BullModule.registerQueue({ name: AGENT_QUEUE }),
    AgentModule,
    OrchestratorModule,
  ],
  providers: [AgentProcessor],
})
export class AgentQueueModule {}

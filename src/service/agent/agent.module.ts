import { Module } from '@nestjs/common';
import { AgentService } from './agent.service';
import { ToolsController } from './tools.controller';

@Module({
  controllers: [ToolsController],
  providers: [AgentService],
  exports: [AgentService],
})
export class AgentModule {}

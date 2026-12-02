import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Job } from 'bullmq';
import type { AppConfig } from '../../config/configuration';
import { AGENT_QUEUE } from '../../redis/redis.constants';
import {
  AgentService,
  OpenAIQuotaExceededError,
} from '../../service/agent/agent.service';
import {
  AgentJobData,
  OrchestratorService,
} from '../../service/orchestrator/orchestrator.service';

/** BullMQ worker that runs one agent per job and reports back. */
@Processor(AGENT_QUEUE)
export class AgentProcessor extends WorkerHost implements OnModuleInit {
  private readonly logger = new Logger(AgentProcessor.name);

  constructor(
    private readonly agentService: AgentService,
    private readonly orchestrator: OrchestratorService,
    private readonly config: ConfigService<AppConfig, true>,
  ) {
    super();
  }

  onModuleInit() {
    this.worker.concurrency = this.config.get('agent.queueConcurrency', {
      infer: true,
    });
  }

  async process(job: Job<AgentJobData>): Promise<void> {
    const { executionId, agentId, agent, input, upstreamContext } = job.data;

    // The execution may have been cancelled or failed while this job waited.
    if (!(await this.orchestrator.isActive(executionId))) return;

    try {
      await this.orchestrator.onAgentStarted(executionId, agentId);

      const fullInput = upstreamContext
        ? `${input}\n\n---\n\nContext from previous steps:\n\n${upstreamContext}`
        : input;
      const result = await this.agentService.run(agent, fullInput);

      await this.orchestrator.onAgentCompleted(executionId, agentId, result);
    } catch (error) {
      if (!(error instanceof OpenAIQuotaExceededError)) {
        this.logger.error(
          `Agent ${agentId} in execution ${executionId} failed`,
          error instanceof Error ? error.stack : String(error),
        );
      }
      await this.orchestrator.onAgentFailed(
        executionId,
        agentId,
        error instanceof Error ? error.message : 'Unknown error',
      );
    }
  }
}

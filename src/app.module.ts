import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AppConfig, configuration } from './config/configuration';
import { typeOrmOptions } from './config/typeorm-options';
import { AnalyticsModule } from './modules/analytics/analytics.module';
import { AuthModule } from './modules/auth/auth.module';
import { AutopilotModule } from './modules/autopilot/autopilot.module';
import { ExecutionModule } from './modules/execution/execution.module';
import { HealthModule } from './modules/health/health.module';
import { StreamModule } from './modules/stream/stream.module';
import { TemplatesModule } from './modules/templates/templates.module';
import { WorkflowModule } from './modules/workflow/workflow.module';
import { AgentQueueModule } from './queue/agent/agent-queue.module';
import { RedisModule } from './redis/redis.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      cache: true,
      load: [configuration],
    }),
    TypeOrmModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<AppConfig, true>) => ({
        ...typeOrmOptions(config.get('database', { infer: true })),
        // Entities are registered by each feature module.
        entities: [],
        autoLoadEntities: true,
      }),
    }),
    BullModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<AppConfig, true>) => ({
        connection: config.get('redis', { infer: true }),
      }),
    }),
    RedisModule,
    AuthModule,
    HealthModule,
    WorkflowModule,
    ExecutionModule,
    StreamModule,
    AnalyticsModule,
    TemplatesModule,
    AutopilotModule,
    AgentQueueModule,
  ],
})
export class AppModule {}

import {
  Global,
  Inject,
  Logger,
  Module,
  OnApplicationShutdown,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';
import type { AppConfig } from '../config/configuration';
import { ExecutionEventsService } from './execution-events.service';
import { REDIS_CLIENT, REDIS_SUBSCRIBER } from './redis.constants';

const redisFactory =
  (name: string) => (config: ConfigService<AppConfig, true>) => {
    const logger = new Logger(`Redis:${name}`);
    const client = new Redis({
      ...config.get('redis', { infer: true }),
      maxRetriesPerRequest: null,
    });
    client.on('error', (error) => logger.error(error.message));
    return client;
  };

@Global()
@Module({
  providers: [
    {
      provide: REDIS_CLIENT,
      inject: [ConfigService],
      useFactory: redisFactory('client'),
    },
    {
      // A connection in subscriber mode cannot run other commands, so it gets
      // its own client.
      provide: REDIS_SUBSCRIBER,
      inject: [ConfigService],
      useFactory: redisFactory('subscriber'),
    },
    ExecutionEventsService,
  ],
  exports: [REDIS_CLIENT, REDIS_SUBSCRIBER, ExecutionEventsService],
})
export class RedisModule implements OnApplicationShutdown {
  constructor(
    @Inject(REDIS_CLIENT) private readonly client: Redis,
    @Inject(REDIS_SUBSCRIBER) private readonly subscriber: Redis,
  ) {}

  async onApplicationShutdown() {
    await Promise.allSettled([this.client.quit(), this.subscriber.quit()]);
  }
}

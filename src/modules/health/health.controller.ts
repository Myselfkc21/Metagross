import {
  Controller,
  Get,
  Inject,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import Redis from 'ioredis';
import { DataSource } from 'typeorm';
import { ResponseMessage } from '../../common/response';
import { REDIS_CLIENT } from '../../redis/redis.constants';
import { Public } from '../auth/auth.decorators';

@ApiTags('Health')
@Controller('health')
export class HealthController {
  constructor(
    private readonly dataSource: DataSource,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
  ) {}

  @Public()
  @Get()
  @ApiOperation({
    summary: 'Liveness and dependency check',
    description: 'Returns 503 if MySQL or Redis is unreachable.',
  })
  @ResponseMessage('Healthy')
  async check() {
    const [database, redis] = await Promise.all([
      this.dataSource.query('SELECT 1').then(
        () => 'up' as const,
        () => 'down' as const,
      ),
      this.redis.ping().then(
        () => 'up' as const,
        () => 'down' as const,
      ),
    ]);
    const status = {
      database,
      redis,
      uptimeSeconds: Math.round(process.uptime()),
    };

    if (database === 'down' || redis === 'down') {
      throw new ServiceUnavailableException({
        message: `Unhealthy: database ${database}, redis ${redis}`,
      });
    }
    return status;
  }
}

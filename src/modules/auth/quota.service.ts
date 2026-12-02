import { HttpException, HttpStatus, Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';
import type { AppConfig } from '../../config/configuration';
import { REDIS_CLIENT } from '../../redis/redis.constants';
import type { AuthUser } from './auth.decorators';

export interface Quota {
  used: number;
  limit: number;
  /** When the counter resets (start of the next UTC day). */
  resetsAt: string;
}

/**
 * Daily allowance of model-backed actions (starting a run, generating a
 * workflow) per user, so a public deployment can't drain the OpenAI account.
 * Counters live in Redis and expire at the end of the UTC day.
 */
@Injectable()
export class QuotaService {
  constructor(
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    private readonly config: ConfigService<AppConfig, true>,
  ) {}

  async get(user: AuthUser): Promise<Quota> {
    const used = Number((await this.redis.get(this.key(user))) ?? 0);
    return { used, limit: this.limit(user), resetsAt: nextUtcMidnight() };
  }

  /** Uses one unit of quota, or throws 429 if none is left. */
  async consume(user: AuthUser): Promise<void> {
    const key = this.key(user);
    const [[, used]] = (await this.redis
      .multi()
      .incr(key)
      .expire(key, 60 * 60 * 26)
      .exec()) as [[Error | null, number], unknown];
    if (used > this.limit(user)) {
      await this.redis.decr(key);
      throw new HttpException(
        user.isDemo
          ? 'The demo account has used today’s runs. Sign in with Google to keep going, or come back tomorrow.'
          : 'You’ve reached today’s run limit. It resets at midnight UTC.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  /** Gives a unit back, e.g. when the action failed before using the model. */
  async refund(user: AuthUser): Promise<void> {
    await this.redis.decr(this.key(user));
  }

  private limit(user: AuthUser): number {
    return user.isDemo
      ? this.config.get('demo.dailyRunLimit', { infer: true })
      : this.config.get('userDailyRunLimit', { infer: true });
  }

  private key(user: AuthUser): string {
    return `quota:${user.id}:${new Date().toISOString().slice(0, 10)}`;
  }
}

function nextUtcMidnight(): string {
  const now = new Date();
  return new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1),
  ).toISOString();
}

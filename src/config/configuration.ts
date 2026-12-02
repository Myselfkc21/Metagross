/**
 * Single source of truth for runtime configuration.
 *
 * Every environment variable the app reads is parsed and validated here, so a
 * misconfigured deployment fails at boot with a clear message instead of
 * failing later on the first request.
 */

export interface AppConfig {
  nodeEnv: string;
  port: number;
  corsOrigins: string[] | true;
  database: {
    host: string;
    port: number;
    username: string;
    password: string;
    database: string;
    synchronize: boolean;
    logging: boolean;
  };
  redis: {
    host: string;
    port: number;
    password?: string;
  };
  openai: {
    apiKey: string;
    defaultModel: string;
    maxTokens: number;
  };
  agent: {
    maxToolIterations: number;
    queueConcurrency: number;
    executionStateTtlSeconds: number;
  };
  auth: {
    jwtSecret: string;
    /** Session lifetime, e.g. "7d". */
    jwtExpiresIn: string;
    /** OAuth client id; Google sign-in is disabled when unset. */
    googleClientId?: string;
  };
  demo: {
    /** Allow signing in to the shared demo account without Google. */
    enabled: boolean;
    dailyRunLimit: number;
  };
  /** Runs + AI generations each user may start per UTC day. */
  userDailyRunLimit: number;
}

type Env = Record<string, string | undefined>;

function int(env: Env, key: string, fallback: number, errors: string[]) {
  const raw = env[key];
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value <= 0) {
    errors.push(`${key} must be a positive integer (got "${raw}")`);
    return fallback;
  }
  return value;
}

function bool(env: Env, key: string, fallback = false) {
  const raw = env[key];
  if (raw === undefined || raw === '') return fallback;
  return raw.toLowerCase() === 'true';
}

function required(env: Env, key: string, errors: string[]) {
  const value = env[key];
  if (!value) errors.push(`${key} is required`);
  return value ?? '';
}

export function buildConfig(env: Env = process.env): AppConfig {
  const errors: string[] = [];

  // DATABASE_DATABASE is the legacy name; keep accepting it so existing
  // deployments don't break.
  env = { ...env, DATABASE_NAME: env.DATABASE_NAME ?? env.DATABASE_DATABASE };

  const corsRaw = env.CORS_ORIGIN?.trim();
  const corsOrigins =
    !corsRaw || corsRaw === '*'
      ? true
      : corsRaw.split(',').map((origin) => origin.trim());

  const config: AppConfig = {
    nodeEnv: env.NODE_ENV ?? 'development',
    port: int(env, 'PORT', 3000, errors),
    corsOrigins,
    database: {
      host: env.DATABASE_HOST ?? 'localhost',
      port: int(env, 'DATABASE_PORT', 3306, errors),
      username: required(env, 'DATABASE_USER', errors),
      password: env.DATABASE_PASSWORD ?? '',
      database: required(env, 'DATABASE_NAME', errors),
      synchronize: bool(env, 'DATABASE_SYNCHRONIZE'),
      logging: bool(env, 'DATABASE_LOGGING'),
    },
    redis: {
      host: env.REDIS_HOST ?? 'localhost',
      port: int(env, 'REDIS_PORT', 6379, errors),
      password: env.REDIS_PASSWORD || undefined,
    },
    openai: {
      apiKey: required(env, 'OPENAI_API_KEY', errors),
      defaultModel: env.OPENAI_MODEL ?? 'gpt-4o',
      maxTokens: int(env, 'OPENAI_MAX_TOKENS', 1024, errors),
    },
    agent: {
      maxToolIterations: int(env, 'AGENT_MAX_TOOL_ITERATIONS', 8, errors),
      queueConcurrency: int(env, 'AGENT_QUEUE_CONCURRENCY', 5, errors),
      executionStateTtlSeconds: int(
        env,
        'EXECUTION_STATE_TTL_SECONDS',
        60 * 60 * 24,
        errors,
      ),
    },
    auth: {
      jwtSecret: required(env, 'JWT_SECRET', errors),
      jwtExpiresIn: env.JWT_EXPIRES_IN || '7d',
      googleClientId: env.GOOGLE_CLIENT_ID || undefined,
    },
    demo: {
      enabled: bool(env, 'DEMO_ENABLED', true),
      dailyRunLimit: int(env, 'DEMO_DAILY_RUN_LIMIT', 25, errors),
    },
    userDailyRunLimit: int(env, 'USER_DAILY_RUN_LIMIT', 100, errors),
  };

  if (config.auth.jwtSecret.length > 0 && config.auth.jwtSecret.length < 32) {
    errors.push('JWT_SECRET must be at least 32 characters');
  }

  if (errors.length > 0) {
    throw new Error(
      `Invalid configuration:\n  - ${errors.join('\n  - ')}\n` +
        'See .env.example for the full list of settings.',
    );
  }

  return config;
}

/** Loader for `ConfigModule.forRoot({ load: [...] })`. */
export const configuration = () => buildConfig();

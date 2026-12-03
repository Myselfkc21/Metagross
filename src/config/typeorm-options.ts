import { join } from 'path';
import type { DataSourceOptions } from 'typeorm';
import type { AppConfig } from './configuration';

export function typeOrmOptions(
  database: AppConfig['database'],
): DataSourceOptions {
  return {
    type: 'mysql',
    host: database.host,
    port: database.port,
    username: database.username,
    password: database.password,
    database: database.database,
    synchronize: database.synchronize,
    logging: database.logging,
    // Read and write timestamps as UTC regardless of the server's timezone.
    timezone: 'Z',
    migrationsTableName: 'migrations',
    // Resolve relative to this file so the same config works for ts-node (src/)
    // and for the compiled build (dist/).
    entities: [
      join(__dirname, '..', 'database', 'entities', '*.entity.{ts,js}'),
    ],
    migrations: [join(__dirname, '..', 'database', 'migrations', '*.{ts,js}')],
  };
}

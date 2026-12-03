/**
 * TypeORM DataSource for the migration CLI (`npm run migration:*`).
 * The running app builds its connection from the same options in AppModule.
 */
import * as dotenv from 'dotenv';
import { DataSource } from 'typeorm';
import { buildConfig } from './configuration';
import { typeOrmOptions } from './typeorm-options';

dotenv.config({ quiet: true });

// Migrations don't need the OpenAI key or the session secret.
const config = buildConfig({
  OPENAI_API_KEY: 'unused',
  JWT_SECRET: 'unused-by-migrations-unused-by-migrations',
  ...process.env,
});

export default new DataSource(typeOrmOptions(config.database));

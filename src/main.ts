import { Logger, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory, Reflector } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module';
import {
  AllExceptionsFilter,
  ResponseEnvelopeInterceptor,
} from './common/response';
import type { AppConfig } from './config/configuration';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  const config = app.get<ConfigService<AppConfig, true>>(ConfigService);

  app.enableCors({
    origin: config.get('corsOrigins', { infer: true }),
    credentials: true,
  });
  app.useGlobalPipes(new ValidationPipe({ transform: true }));
  app.useGlobalInterceptors(
    new ResponseEnvelopeInterceptor(app.get(Reflector)),
  );
  app.useGlobalFilters(new AllExceptionsFilter());
  app.enableShutdownHooks();

  SwaggerModule.setup('api', app, () =>
    SwaggerModule.createDocument(
      app,
      new DocumentBuilder()
        .setTitle('Metagross API')
        .setDescription(
          'Build multi-agent workflows as DAGs, run them, and stream progress live.',
        )
        .setVersion(process.env.npm_package_version ?? '0.1.0')
        .build(),
    ),
  );

  const port = config.get('port', { infer: true });
  await app.listen(port);
  Logger.log(
    `Listening on http://localhost:${port} (API docs at /api)`,
    'Bootstrap',
  );
}

void bootstrap();

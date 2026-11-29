import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import helmet from 'helmet';

/**
 * HTTP-level setup shared by main.ts and the e2e tests, so both run the API
 * exactly the same way: the /api prefix, security headers and CORS.
 */
export function configureApp(app: INestApplication): void {
  const config = app.get(ConfigService);

  app.setGlobalPrefix('api');

  if (config.get<boolean>('app.trustProxy')) {
    (app as NestExpressApplication).set('trust proxy', 1);
  }

  // Security headers. The API only serves JSON, so the strict defaults fit.
  app.use(helmet());

  // Only the known frontends may call the API from a browser.
  app.enableCors({
    origin: config.getOrThrow<string[]>('app.corsOrigins'),
    methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
    maxAge: 600,
  });
}

import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import helmet from 'helmet';

/**
 * HTTP-level setup shared by main.ts and the e2e tests, so both run the API
 * exactly the same way: the /api prefix, security headers, CORS and Swagger.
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
    allowedHeaders: ['Content-Type', 'Authorization', 'Idempotency-Key'],
    maxAge: 600,
  });

  if (config.get<boolean>('app.swaggerEnabled')) {
    setupSwagger(app);
  }
}

/**
 * Swagger UI at /api/docs and the raw OpenAPI JSON at /api/docs-json.
 * docs/API_CONTRACT.md stays the source of truth for business rules and
 * error codes; this page is for trying the endpoints.
 */
function setupSwagger(app: INestApplication): void {
  const document = new DocumentBuilder()
    .setTitle('Route-Matching Freight API')
    .setDescription(
      'Matches agricultural loads with trucks already travelling the ' +
        'Latakia → Damascus corridor. Business rules and error codes: ' +
        'docs/API_CONTRACT.md. Sign in with POST /api/auth/login, then ' +
        'paste the accessToken in "Authorize".',
    )
    .setVersion('0.2')
    .addBearerAuth()
    .build();

  SwaggerModule.setup(
    'docs',
    app,
    () => SwaggerModule.createDocument(app, document),
    {
      useGlobalPrefix: true,
      swaggerOptions: { persistAuthorization: true },
    },
  );
}

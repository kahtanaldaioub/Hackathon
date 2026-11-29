import { registerAs } from '@nestjs/config';

/** Frontends allowed to call the API from a browser when CORS_ORIGINS is not set. */
const DEFAULT_CORS_ORIGINS = [
  'https://b4f-hackathon-frontend.vercel.app',
  'http://localhost:5173',
];

export default registerAs('app', () => {
  const port = Number(process.env.PORT ?? 3000);

  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('PORT must be an integer between 1 and 65535');
  }

  const requestTimeoutMs = Number(process.env.REQUEST_TIMEOUT_MS ?? 10_000);
  if (!Number.isInteger(requestTimeoutMs) || requestTimeoutMs < 1000) {
    throw new Error('REQUEST_TIMEOUT_MS must be an integer of at least 1000');
  }

  const corsOrigins = process.env.CORS_ORIGINS
    ? process.env.CORS_ORIGINS.split(',')
        .map((origin) => origin.trim().replace(/\/+$/, ''))
        .filter(Boolean)
    : DEFAULT_CORS_ORIGINS;

  return {
    environment: process.env.NODE_ENV ?? 'development',
    port,
    corsOrigins,
    /** Set TRUST_PROXY=true when the API runs behind a proxy (Render, Railway…) so rate limits see real client IPs. */
    trustProxy: process.env.TRUST_PROXY === 'true',
    /** Longest a request may take before the API answers 408 (TimeoutInterceptor). */
    requestTimeoutMs,
    /** Swagger UI at /api/docs. On unless SWAGGER_ENABLED=false. */
    swaggerEnabled: process.env.SWAGGER_ENABLED !== 'false',
  };
});

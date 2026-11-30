import { applyDecorators, UseInterceptors } from '@nestjs/common';
import { IdempotencyInterceptor } from './idempotency.interceptor.js';

/**
 * Route decorator enabling `Idempotency-Key` handling (contract 1, 5.5, 5.6).
 * Use on `POST /loads` and `POST /requests` create handlers.
 */
export function Idempotent(): MethodDecorator {
  return applyDecorators(UseInterceptors(IdempotencyInterceptor));
}

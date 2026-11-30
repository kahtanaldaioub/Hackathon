import {
  BadRequestException,
  type CallHandler,
  type ExecutionContext,
  HttpStatus,
  Injectable,
  type NestInterceptor,
} from '@nestjs/common';
import { HTTP_CODE_METADATA } from '@nestjs/common/constants.js';
import { createHash } from 'node:crypto';
import type { Request } from 'express';
import { of, type Observable } from 'rxjs';
import { tap } from 'rxjs/operators';
import type { AccessTokenPayload } from '../../auth/auth.types.js';
import { businessError, ErrorCode } from '../errors.js';
import {
  IDEMPOTENCY_KEY_MAX_LENGTH,
  IDEMPOTENCY_KEY_MIN_LENGTH,
  IDEMPOTENCY_POLL_TIMEOUT_MS,
  IdempotencyService,
} from './idempotency.service.js';

interface IdempotentRequest extends Request {
  user?: AccessTokenPayload;
}

/** JSON.stringify with object keys sorted, so equal bodies hash equally. */
function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value) ?? 'null';
  }
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(',')}]`;
  }
  const record = value as Record<string, unknown>;
  const entries = Object.keys(record)
    .sort()
    .filter((key) => record[key] !== undefined)
    .map((key) => `${JSON.stringify(key)}:${stableStringify(record[key])}`);
  return `{${entries.join(',')}}`;
}

export function hashRequestBody(body: unknown): string {
  return createHash('sha256')
    .update(stableStringify(body ?? {}))
    .digest('hex');
}

/** The status Nest will send for this route (HttpCode override or default). */
function resolveStatusCode(context: ExecutionContext): number {
  const override = Reflect.getMetadata(
    HTTP_CODE_METADATA,
    context.getHandler(),
  ) as number | undefined;
  if (override !== undefined) {
    return override;
  }
  const request = context.switchToHttp().getRequest<IdempotentRequest>();
  return request.method === 'POST'
    ? HttpStatus.CREATED
    : HttpStatus.OK;
}

/**
 * Implements the `Idempotency-Key` header contract for `POST /loads` and
 * `POST /requests` (contract 1, 5.5, 5.6). Applied with `@Idempotent()`:
 *
 * - No header → the handler runs untouched.
 * - Header present → reserve (userId, key) before the handler runs; a stored
 *   completed record replays its original response; a different body hash →
 *   409 IDEMPOTENCY_KEY_REUSED; a live in-progress record is polled until it
 *   completes or the ~10 s budget is exhausted (then 408 REQUEST_TIMEOUT).
 * - Handler success stores statusCode + body as 'completed'; any failure
 *   deletes the reservation so the client can retry.
 */
@Injectable()
export class IdempotencyInterceptor implements NestInterceptor {
  constructor(private readonly idempotency: IdempotencyService) {}

  async intercept(
    context: ExecutionContext,
    next: CallHandler,
  ): Promise<Observable<unknown>> {
    const request = context.switchToHttp().getRequest<IdempotentRequest>();
    const key = request.headers['idempotency-key'];
    if (key === undefined || request.user === undefined) {
      return next.handle();
    }
    if (
      typeof key !== 'string' ||
      key.length < IDEMPOTENCY_KEY_MIN_LENGTH ||
      key.length > IDEMPOTENCY_KEY_MAX_LENGTH
    ) {
      throw new BadRequestException(
        `Idempotency-Key must be ${IDEMPOTENCY_KEY_MIN_LENGTH}-${IDEMPOTENCY_KEY_MAX_LENGTH} characters`,
      );
    }

    const requestHash = hashRequestBody(request.body);
    const input = {
      userId: request.user.sub,
      key,
      method: request.method,
      path: request.path,
    };

    // Total wait budget for in-progress reservations; the outer
    // TimeoutInterceptor still applies on top of this.
    const deadline = Date.now() + IDEMPOTENCY_POLL_TIMEOUT_MS;
    for (let round = 0; round < 3; round += 1) {
      const reservation = await this.idempotency.begin({
        ...input,
        requestHash,
      });

      if (reservation.kind === 'acquired') {
        const statusCode = resolveStatusCode(context);
        return next.handle().pipe(
          tap({
            next: (body: unknown) =>
              void this.idempotency.complete(reservation.id, statusCode, body),
            error: () => void this.idempotency.release(reservation.id),
          }),
        );
      }
      if (reservation.kind === 'conflict') {
        throw businessError(
          HttpStatus.CONFLICT,
          ErrorCode.IDEMPOTENCY_KEY_REUSED,
          'Idempotency-Key was already used with a different body',
        );
      }
      if (reservation.kind === 'replay') {
        // The stored status always equals this route's resolved status; the
        // response pipeline applies it again, so only the body is replayed.
        return of(reservation.body);
      }

      // in_progress: another request holds the reservation (e.g. the first
      // attempt answered 408 while its handler kept running). Poll for its
      // stored response instead of inventing an error the contract lacks.
      const remaining = deadline - Date.now();
      if (remaining <= 0) {
        break;
      }
      const waited = await this.idempotency.awaitCompletion(
        reservation.id,
        remaining,
      );
      if (waited.kind === 'completed') {
        return of(waited.body);
      }
      if (waited.kind === 'timeout') {
        break;
      }
      // 'gone': the other handler failed and released the key — loop and
      // try to reserve it ourselves.
    }

    throw businessError(
      HttpStatus.REQUEST_TIMEOUT,
      ErrorCode.REQUEST_TIMEOUT,
      'The original request with this Idempotency-Key is still being processed',
    );
  }
}

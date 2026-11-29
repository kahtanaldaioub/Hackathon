import {
  type CallHandler,
  type ExecutionContext,
  HttpStatus,
  Injectable,
  type NestInterceptor,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  type Observable,
  TimeoutError,
  catchError,
  throwError,
  timeout,
} from 'rxjs';
import { ErrorCode, businessError } from '../errors.js';

/**
 * Answers `408 REQUEST_TIMEOUT` when a handler takes longer than
 * `app.requestTimeoutMs` (env `REQUEST_TIMEOUT_MS`, default 10 s), instead of
 * leaving the client waiting on a slow or stuck database call.
 *
 * It only stops the wait for the response: work already sent to MongoDB
 * still finishes or rolls back on its own (writes run in transactions).
 */
@Injectable()
export class TimeoutInterceptor implements NestInterceptor {
  private readonly timeoutMs: number;

  constructor(config: ConfigService) {
    this.timeoutMs = config.getOrThrow<number>('app.requestTimeoutMs');
  }

  intercept(
    _context: ExecutionContext,
    next: CallHandler,
  ): Observable<unknown> {
    return next.handle().pipe(
      timeout(this.timeoutMs),
      catchError((error: unknown) =>
        throwError(() =>
          error instanceof TimeoutError
            ? businessError(
                HttpStatus.REQUEST_TIMEOUT,
                ErrorCode.REQUEST_TIMEOUT,
                `The request took longer than ${this.timeoutMs} ms`,
              )
            : error,
        ),
      ),
    );
  }
}

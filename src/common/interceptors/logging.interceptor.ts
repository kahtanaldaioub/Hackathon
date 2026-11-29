import {
  type CallHandler,
  type ExecutionContext,
  Injectable,
  Logger,
  type NestInterceptor,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import type { Observable } from 'rxjs';
import type { AccessTokenPayload } from '../../auth/auth.types.js';

/**
 * One log line per HTTP request: method, path, status, duration and the
 * signed-in user's id (when there is one). Bodies are never logged, so
 * passwords and delivery codes stay out of the logs.
 *
 * Example: `POST /api/requests 201 42ms user=6750a3...`
 *
 * The line is written when the response is sent, so the status is the real
 * one: `@HttpCode` on success, or whatever HttpExceptionFilter answered.
 */
@Injectable()
export class LoggingInterceptor implements NestInterceptor {
  private readonly logger = new Logger('HTTP');

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') {
      return next.handle();
    }

    const http = context.switchToHttp();
    const request = http.getRequest<Request & { user?: AccessTokenPayload }>();
    const response = http.getResponse<Response>();
    const startedAt = performance.now();

    response.once('finish', () => {
      const ms = Math.round(performance.now() - startedAt);
      const user = request.user?.sub ? ` user=${request.user.sub}` : '';
      const line = `${request.method} ${request.originalUrl} ${response.statusCode} ${ms}ms${user}`;

      if (response.statusCode >= 500) {
        this.logger.error(line);
      } else if (response.statusCode >= 400) {
        this.logger.warn(line);
      } else {
        this.logger.log(line);
      }
    });

    return next.handle();
  }
}

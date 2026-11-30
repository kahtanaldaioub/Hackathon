import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR, APP_PIPE } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AuditService } from './audit.service.js';
import { HttpExceptionFilter } from './filters/http-exception.filter.js';
import { LoggingInterceptor } from './interceptors/logging.interceptor.js';
import { TimeoutInterceptor } from './interceptors/timeout.interceptor.js';
import { GlobalValidationPipe } from './pipes/global-validation.pipe.js';

/** Default rate limit per client IP. Sign-in routes set stricter ones with @Throttle. */
export const DEFAULT_RATE_LIMIT = { ttl: 60_000, limit: 100 };

@Module({
  imports: [
    ThrottlerModule.forRoot([{ name: 'default', ...DEFAULT_RATE_LIMIT }]),
  ],
  providers: [
    AuditService,
    {
      provide: APP_FILTER,
      useClass: HttpExceptionFilter,
    },
    {
      provide: APP_PIPE,
      useClass: GlobalValidationPipe,
    },
    {
      provide: APP_GUARD,
      useClass: ThrottlerGuard,
    },
    // Order matters: the first interceptor wraps the second, so the log line
    // also covers requests that TimeoutInterceptor cut off with 408.
    {
      provide: APP_INTERCEPTOR,
      useClass: LoggingInterceptor,
    },
    {
      provide: APP_INTERCEPTOR,
      useClass: TimeoutInterceptor,
    },
  ],
  exports: [AuditService],
})
export class CommonModule {}

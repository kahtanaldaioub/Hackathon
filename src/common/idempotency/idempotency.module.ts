import { Global, Module } from '@nestjs/common';
import { IdempotencyService } from './idempotency.service.js';

/**
 * Global so `@Idempotent()` can be used on controllers in any feature module
 * without each module importing it. The models come from the global
 * ModelsModule.
 */
@Global()
@Module({
  providers: [IdempotencyService],
  exports: [IdempotencyService],
})
export class IdempotencyModule {}

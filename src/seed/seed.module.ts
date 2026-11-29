import { Module } from '@nestjs/common';
import { DemoSeeder } from './demo.seeder.js';

/**
 * Owner: Muhyar. Phase 1 adds delivered requests and ratings so
 * GET /stats/corridor shows real numbers.
 */
@Module({
  providers: [DemoSeeder],
  exports: [DemoSeeder],
})
export class SeedModule {}

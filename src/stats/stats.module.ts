import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { StatsController } from './stats.controller.js';
import { StatsService } from './stats.service.js';

/** Owner: Muhyar. GET /stats/corridor (contract 5.8). */
@Module({
  imports: [AuthModule],
  controllers: [StatsController],
  providers: [StatsService],
  // AdminModule embeds corridor() inside GET /admin/overview.
  exports: [StatsService],
})
export class StatsModule {}

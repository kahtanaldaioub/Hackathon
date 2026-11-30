import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { CommonModule } from '../common/common.module.js';
import { LoadsModule } from '../loads/loads.module.js';
import { RequestsModule } from '../requests/requests.module.js';
import { StatsModule } from '../stats/stats.module.js';
import { TripsModule } from '../trips/trips.module.js';
import { AdminController } from './admin.controller.js';
import { AdminService } from './admin.service.js';

/** Owner: Muhyar. GET /admin/* read endpoints (contract 5.11). */
@Module({
  imports: [
    AuthModule,
    CommonModule,
    LoadsModule,
    RequestsModule,
    StatsModule,
    TripsModule,
  ],
  controllers: [AdminController],
  providers: [AdminService],
})
export class AdminModule {}

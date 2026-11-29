import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { TripsController } from './trips.controller.js';
import { TripsService } from './trips.service.js';

/** Owner: Muhyar. /trips/* (contract 5.4). */
@Module({
  imports: [AuthModule],
  controllers: [TripsController],
  providers: [TripsService],
})
export class TripsModule {}

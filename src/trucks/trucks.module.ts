import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { TrucksController } from './trucks.controller.js';
import { TrucksService } from './trucks.service.js';

/** Owner: Muhyar. POST /trucks, GET /trucks/mine (contract 5.3). */
@Module({
  imports: [AuthModule],
  controllers: [TrucksController],
  providers: [TrucksService],
})
export class TrucksModule {}

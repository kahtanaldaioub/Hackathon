import { CacheModule } from '@nestjs/cache-manager';
import { Module } from '@nestjs/common';
import { CitiesController } from './cities.controller.js';
import { CitiesService } from './cities.service.js';

@Module({
  // In-memory cache for GET /cities. The list only changes on restart
  // (CitiesService re-syncs the corridor then), so a long TTL is safe.
  imports: [CacheModule.register()],
  controllers: [CitiesController],
  providers: [CitiesService],
  exports: [CitiesService],
})
export class CitiesModule {}

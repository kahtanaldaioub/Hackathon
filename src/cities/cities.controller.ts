import { CacheInterceptor, CacheTTL } from '@nestjs/cache-manager';
import { Controller, Get, UseInterceptors } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { CitiesService } from './cities.service.js';

/** One hour, in milliseconds (cache-manager v7 uses ms). */
const CITIES_CACHE_TTL_MS = 60 * 60 * 1000;

@ApiTags('cities')
@Controller('cities')
export class CitiesController {
  constructor(private readonly citiesService: CitiesService) {}

  /**
   * Public: the corridor cities, sorted by `corridorOrder`. Every screen asks
   * for them, so the answer is cached in memory instead of hitting MongoDB.
   */
  @Get()
  @UseInterceptors(CacheInterceptor)
  @CacheTTL(CITIES_CACHE_TTL_MS)
  findAll() {
    return this.citiesService.findAll();
  }
}

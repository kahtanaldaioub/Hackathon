import { Controller, Get } from '@nestjs/common';
import { CitiesService } from './cities.service.js';

@Controller('cities')
export class CitiesController {
  constructor(private readonly citiesService: CitiesService) {}

  /** Public: the corridor cities, sorted by `corridorOrder`. */
  @Get()
  findAll() {
    return this.citiesService.findAll();
  }
}

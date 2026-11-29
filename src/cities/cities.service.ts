import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import { City, type CityDocument } from '../database/schemas/city.schema.js';
import { CORRIDOR_CITIES } from './corridor.js';

@Injectable()
export class CitiesService implements OnApplicationBootstrap {
  private readonly logger = new Logger(CitiesService.name);

  constructor(@InjectModel(City.name) private readonly cities: Model<City>) {}

  /**
   * Syncs the database with CORRIDOR_CITIES every time the app starts:
   * cities no longer on the corridor are removed, the rest are upserted.
   */
  async onApplicationBootstrap(): Promise<void> {
    await this.cities
      .deleteMany({ nameEn: { $nin: CORRIDOR_CITIES.map((c) => c.nameEn) } })
      .exec();
    await this.cities.bulkWrite(
      CORRIDOR_CITIES.map((city) => ({
        updateOne: {
          filter: { nameEn: city.nameEn },
          update: { $set: city },
          upsert: true,
        },
      })),
    );
    this.logger.log(`Corridor cities ready (${CORRIDOR_CITIES.length})`);
  }

  findAll(): Promise<CityDocument[]> {
    return this.cities.find().sort({ corridorOrder: 1 }).exec();
  }
}

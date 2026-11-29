import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Types, type Model } from 'mongoose';
import { TruckType } from '../database/enums.js';
import { Truck, type TruckDocument } from '../database/schemas/truck.schema.js';
import { CreateTruckDto } from './dto/create-truck.dto.js';

/** The contract's `Truck` shape (section 4). */
export interface TruckResponse {
  id: string;
  type: TruckType;
  capacityKg: number;
  plateNumber: string;
}

@Injectable()
export class TrucksService {
  constructor(@InjectModel(Truck.name) private readonly trucks: Model<Truck>) {}

  async create(driverId: string, dto: CreateTruckDto): Promise<TruckResponse> {
    const truck = await this.trucks.create({
      driverId: new Types.ObjectId(driverId),
      type: dto.type,
      capacityKg: dto.capacityKg,
      plateNumber: dto.plateNumber,
    });
    return serializeTruck(truck);
  }

  async findMine(driverId: string): Promise<TruckResponse[]> {
    const trucks = await this.trucks
      .find({ driverId: new Types.ObjectId(driverId) })
      .sort({ createdAt: 1 })
      .exec();
    return trucks.map(serializeTruck);
  }
}

export function serializeTruck(truck: TruckDocument): TruckResponse {
  return {
    id: truck._id.toString(),
    type: truck.type,
    capacityKg: truck.capacityKg,
    plateNumber: truck.plateNumber,
  };
}

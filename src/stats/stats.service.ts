import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import {
  CAPACITY_RESERVING_STATUSES,
  RequestStatus,
  TripStatus,
} from '../database/enums.js';
import { TransportRequest } from '../database/schemas/request.schema.js';
import { Trip } from '../database/schemas/trip.schema.js';
import { computeCorridorStats, type CorridorStats } from './corridor-stats.js';

/** Cost per kg before the platform, from the field interviews. Override with BASELINE_COST_PER_KG. */
const DEFAULT_BASELINE_COST_PER_KG = 250;

@Injectable()
export class StatsService {
  constructor(
    private readonly config: ConfigService,
    @InjectModel(Trip.name) private readonly trips: Model<Trip>,
    @InjectModel(TransportRequest.name)
    private readonly requests: Model<TransportRequest>,
  ) {}

  async corridor(): Promise<CorridorStats> {
    const [delivered, startedTrips, returnTrips] = await Promise.all([
      this.requests
        .find({ status: RequestStatus.DELIVERED })
        .select('tripId weightKg totalPrice')
        .exec(),
      this.trips
        .find({
          status: { $in: [TripStatus.IN_PROGRESS, TripStatus.COMPLETED] },
        })
        .select('capacityKg stops')
        .exec(),
      this.trips
        .find({ returnOfTripId: { $ne: null } })
        .select('_id')
        .exec(),
    ]);

    const reserving = startedTrips.length
      ? await this.requests
          .find({
            tripId: { $in: startedTrips.map((trip) => trip._id) },
            status: { $in: CAPACITY_RESERVING_STATUSES },
          })
          .select('tripId pickupOrder dropoffOrder weightKg status')
          .exec()
      : [];

    return computeCorridorStats({
      baselineCostPerKg: this.baseline(),
      delivered: delivered.map((r) => ({
        tripId: r.tripId.toString(),
        weightKg: r.weightKg,
        totalPrice: r.totalPrice,
      })),
      occupancyTrips: startedTrips.map((trip) => ({
        capacityKg: trip.capacityKg,
        stopCount: trip.stops.length,
        requests: reserving
          .filter((r) => r.tripId.toString() === trip._id.toString())
          .map((r) => ({
            pickupOrder: r.pickupOrder,
            dropoffOrder: r.dropoffOrder,
            weightKg: r.weightKg,
            status: r.status,
          })),
      })),
      returnTripIds: new Set(returnTrips.map((trip) => trip._id.toString())),
    });
  }

  private baseline(): number {
    const value = Number(this.config.get<string>('BASELINE_COST_PER_KG'));
    return Number.isInteger(value) && value > 0
      ? value
      : DEFAULT_BASELINE_COST_PER_KG;
  }
}

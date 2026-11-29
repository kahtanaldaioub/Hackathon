import { Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Cron, CronExpression } from '@nestjs/schedule';
import type { Model, Types } from 'mongoose';
import { LoadStatus, RequestStatus } from '../database/enums.js';
import { Load } from '../database/schemas/load.schema.js';
import { TransportRequest } from '../database/schemas/request.schema.js';
import { Trip } from '../database/schemas/trip.schema.js';
import { isPendingRequestStale } from './stale-requests.js';

/**
 * Every 5 minutes, rejects `pending` requests whose trip already left (or is
 * no longer `scheduled`) and puts their loads back to `open`, so the shipper
 * can ask another truck without cancelling by hand. Same outcome as when a
 * driver cancels the trip (contract 5.4): status `rejected`, load `open`.
 *
 * Each request is closed in its own transaction, guarded on `status: pending`
 * and `activeRequestId`, so a driver accepting at the same moment wins or
 * loses cleanly and an accepted load is never reopened.
 */
@Injectable()
export class StaleRequestsJob {
  private readonly logger = new Logger(StaleRequestsJob.name);
  private running = false;

  constructor(
    @InjectModel(TransportRequest.name)
    private readonly requests: Model<TransportRequest>,
    @InjectModel(Load.name) private readonly loads: Model<Load>,
    @InjectModel(Trip.name) private readonly trips: Model<Trip>,
  ) {}

  @Cron(CronExpression.EVERY_5_MINUTES, { name: 'stale-pending-requests' })
  async handleCron(): Promise<void> {
    // A slow run must not overlap the next tick.
    if (this.running) {
      return;
    }
    this.running = true;
    try {
      const closed = await this.closeStaleRequests(new Date());
      if (closed > 0) {
        this.logger.log(`Rejected ${closed} stale pending request(s)`);
      }
    } catch (error) {
      this.logger.error(
        'Stale request cleanup failed',
        error instanceof Error ? error.stack : String(error),
      );
    } finally {
      this.running = false;
    }
  }

  /** Returns how many requests it rejected. */
  async closeStaleRequests(now: Date): Promise<number> {
    const pending = await this.requests
      .find({ status: RequestStatus.PENDING })
      .select('_id tripId loadId')
      .lean()
      .exec();
    if (pending.length === 0) {
      return 0;
    }

    const tripIds = [...new Set(pending.map((r) => r.tripId.toString()))];
    const trips = await this.trips
      .find({ _id: { $in: tripIds } })
      .select('_id status departureTime')
      .lean()
      .exec();
    const tripsById = new Map(trips.map((trip) => [trip._id.toString(), trip]));

    let closed = 0;
    for (const request of pending) {
      if (
        !isPendingRequestStale(tripsById.get(request.tripId.toString()), now)
      ) {
        continue;
      }
      if (await this.reject(request._id, request.loadId)) {
        closed += 1;
      }
    }
    return closed;
  }

  private async reject(
    requestId: Types.ObjectId,
    loadId: Types.ObjectId,
  ): Promise<boolean> {
    const session = await this.requests.db.startSession();
    try {
      let rejected = false;
      await session.withTransaction(async () => {
        rejected = false;
        const result = await this.requests
          .updateOne(
            { _id: requestId, status: RequestStatus.PENDING },
            { $set: { status: RequestStatus.REJECTED } },
            { session },
          )
          .exec();
        if (result.modifiedCount !== 1) {
          // Accepted, rejected or cancelled since we read it: leave it alone.
          return;
        }
        await this.loads
          .updateOne(
            { _id: loadId, activeRequestId: requestId },
            { $set: { status: LoadStatus.OPEN, activeRequestId: null } },
            { session },
          )
          .exec();
        rejected = true;
      });
      return rejected;
    } finally {
      await session.endSession();
    }
  }
}

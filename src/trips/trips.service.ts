import {
  BadRequestException,
  HttpStatus,
  Injectable,
  InternalServerErrorException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Types, type ClientSession, type Model } from 'mongoose';
import { computeSegments, type SegmentLoad } from '../common/capacity.js';
import { businessError, ErrorCode } from '../common/errors.js';
import {
  CAPACITY_RESERVING_STATUSES,
  LoadStatus,
  RequestStatus,
  TripStatus,
} from '../database/enums.js';
import { City } from '../database/schemas/city.schema.js';
import { Load } from '../database/schemas/load.schema.js';
import { TransportRequest } from '../database/schemas/request.schema.js';
import { Trip, type TripDocument } from '../database/schemas/trip.schema.js';
import { Truck } from '../database/schemas/truck.schema.js';
import {
  serializeTruck,
  type TruckResponse,
} from '../trucks/trucks.service.js';
import { User, UserRole } from '../users/schemas/user.schema.js';
import { CreateTripDto } from './dto/create-trip.dto.js';
import {
  canTransition,
  returnTripProblem,
  stopsProblem,
  type StopInput,
} from './trip-rules.js';

export interface StopResponse {
  id: string;
  order: number;
  cityId: string;
  cityName: string | null;
  expectedTime: Date;
}

/** The contract's `Trip` shape (section 4). */
export interface TripResponse {
  id: string;
  status: TripStatus;
  driver: {
    id: string;
    name: string | null;
    phone: string | null;
    ratingAvg: number | null;
    ratingCount: number;
  };
  truck: TruckResponse | null;
  capacityKg: number;
  pricePerKg: number;
  stops: StopResponse[];
  segments: (SegmentLoad & {
    fromCityName: string | null;
    toCityName: string | null;
  })[];
  originCityId: string;
  destinationCityId: string;
  departureTime: Date;
  returnOfTripId: string | null;
  createdAt: Date;
  updatedAt: Date;
}

@Injectable()
export class TripsService {
  constructor(
    @InjectModel(Trip.name) private readonly trips: Model<Trip>,
    @InjectModel(Truck.name) private readonly trucks: Model<Truck>,
    @InjectModel(City.name) private readonly cities: Model<City>,
    @InjectModel(User.name) private readonly users: Model<User>,
    @InjectModel(TransportRequest.name)
    private readonly requests: Model<TransportRequest>,
    @InjectModel(Load.name) private readonly loads: Model<Load>,
  ) {}

  async create(driverId: string, dto: CreateTripDto): Promise<TripResponse> {
    const stops: StopInput[] = dto.stops.map((stop) => ({
      cityId: stop.cityId,
      expectedTime: new Date(stop.expectedTime),
    }));
    const problem = stopsProblem(stops, new Date());
    if (problem) {
      throw new BadRequestException(problem);
    }

    const truck = await this.trucks.findById(toObjectId(dto.truckId)).exec();
    if (!truck) {
      throw businessError(
        HttpStatus.NOT_FOUND,
        ErrorCode.TRUCK_NOT_FOUND,
        'Truck not found',
      );
    }
    if (truck.driverId.toString() !== driverId) {
      throw businessError(
        HttpStatus.FORBIDDEN,
        ErrorCode.TRUCK_NOT_YOURS,
        'This truck belongs to another driver',
      );
    }

    const cityIds = stops.map((stop) => new Types.ObjectId(stop.cityId));
    const knownCities = await this.cities
      .countDocuments({ _id: { $in: cityIds } })
      .exec();
    if (knownCities !== cityIds.length) {
      throw new BadRequestException('Every stop city must exist');
    }

    let returnOfTripId: Types.ObjectId | null = null;
    if (dto.returnOfTripId) {
      returnOfTripId = toObjectId(dto.returnOfTripId);
      const original = await this.trips.findById(returnOfTripId).exec();
      const lastStop = original
        ? [...original.stops].sort((a, b) => b.order - a.order)[0]
        : undefined;
      const reason =
        original && lastStop
          ? returnTripProblem(
              {
                driverId: original.driverId.toString(),
                status: original.status,
                destinationCityId: original.destinationCityId.toString(),
                arrivalTime: lastStop.expectedTime,
              },
              driverId,
              stops[0]!,
            )
          : 'The original trip does not exist';
      if (reason) {
        throw businessError(
          HttpStatus.CONFLICT,
          ErrorCode.INVALID_RETURN_TRIP,
          reason,
        );
      }
    }

    const trip = await this.trips.create({
      driverId: new Types.ObjectId(driverId),
      truckId: truck._id,
      capacityKg: truck.capacityKg,
      pricePerKg: dto.pricePerKg,
      stops: stops.map((stop, order) => ({
        order,
        cityId: new Types.ObjectId(stop.cityId),
        expectedTime: stop.expectedTime,
      })),
      status: TripStatus.SCHEDULED,
      returnOfTripId,
      originCityId: cityIds[0],
      destinationCityId: cityIds[cityIds.length - 1],
      departureTime: stops[0]!.expectedTime,
    });
    return (await this.serializeTrips([trip]))[0]!;
  }

  async findMine(
    driverId: string,
    status?: TripStatus,
  ): Promise<TripResponse[]> {
    const filter: { driverId: Types.ObjectId; status?: TripStatus } = {
      driverId: new Types.ObjectId(driverId),
    };
    if (status !== undefined) {
      filter.status = status;
    }
    const trips = await this.trips
      .find(filter)
      .sort({ departureTime: 1 })
      .exec();
    return this.serializeTrips(trips);
  }

  /** The driver who owns the trip, or any shipper (contract 5.4). */
  async findOne(
    userId: string,
    role: UserRole,
    id: string,
  ): Promise<TripResponse> {
    const trip = await this.findTrip(id);
    if (role === UserRole.DRIVER && trip.driverId.toString() !== userId) {
      throw businessError(
        HttpStatus.FORBIDDEN,
        ErrorCode.FORBIDDEN,
        'This trip belongs to another driver',
      );
    }
    return (await this.serializeTrips([trip]))[0]!;
  }

  async updateStatus(
    driverId: string,
    id: string,
    next: TripStatus,
  ): Promise<TripResponse> {
    const trip = await this.findTrip(id);
    if (trip.driverId.toString() !== driverId) {
      throw businessError(
        HttpStatus.FORBIDDEN,
        ErrorCode.FORBIDDEN,
        'This trip belongs to another driver',
      );
    }
    if (!canTransition(trip.status, next)) {
      throw invalidTransition(trip.status, next);
    }

    if (next === TripStatus.CANCELLED || next === TripStatus.COMPLETED) {
      return this.closeTrip(id, next, { actor: 'driver', driverId });
    }

    const updated = await this.trips
      .findOneAndUpdate(
        { _id: trip._id, status: trip.status },
        { $set: { status: next } },
        { new: true },
      )
      .exec();
    if (!updated) {
      // Someone else changed the status between our read and our write.
      throw invalidTransition(trip.status, next);
    }
    return (await this.serializeTrips([updated]))[0]!;
  }

  /**
   * Closes a trip as `completed` or `cancelled` in one transaction under the
   * trip lock (contract 5.4 and 5.11): pending requests are rejected and their
   * loads reopened; accepted requests are either cancelled (admin cancel, or
   * admin complete with `forceCancelUndelivered`) or block the close. The
   * driver endpoint calls this with `actor: 'driver'`; the admin module calls
   * it with `actor: 'admin'` and its own allowed-from statuses.
   */
  async closeTrip(
    tripId: string,
    target: TripStatus.COMPLETED | TripStatus.CANCELLED,
    options: {
      actor: 'driver' | 'admin';
      driverId?: string;
      forceCancelUndelivered?: boolean;
    },
    session?: ClientSession,
  ): Promise<TripResponse> {
    const trip = await this.findTrip(tripId);
    if (options.actor === 'driver') {
      if (
        !options.driverId ||
        trip.driverId.toString() !== options.driverId
      ) {
        throw businessError(
          HttpStatus.FORBIDDEN,
          ErrorCode.FORBIDDEN,
          'This trip belongs to another driver',
        );
      }
      // Driver moves stay exactly as PATCH /trips/:id/status allows them.
      const allowedFrom =
        target === TripStatus.COMPLETED
          ? [TripStatus.IN_PROGRESS]
          : [TripStatus.SCHEDULED];
      if (!allowedFrom.includes(trip.status)) {
        throw invalidTransition(trip.status, target);
      }
    } else if (
      trip.status !== TripStatus.SCHEDULED &&
      trip.status !== TripStatus.IN_PROGRESS
    ) {
      throw invalidTransition(trip.status, target);
    }

    // An outer session means the caller owns the transaction (admin module).
    let updated: TripDocument | null = null;
    if (session) {
      updated = await this.closeTripInTransaction(session, trip, target, options);
    } else {
      const ownSession = await this.trips.db.startSession();
      try {
        await ownSession.withTransaction(async () => {
          updated = await this.closeTripInTransaction(
            ownSession,
            trip,
            target,
            options,
          );
        });
      } finally {
        await ownSession.endSession();
      }
    }
    if (!updated) {
      throw invalidTransition(trip.status, target);
    }
    return (await this.serializeTrips([updated]))[0]!;
  }

  private async closeTripInTransaction(
    session: ClientSession,
    trip: TripDocument,
    target: TripStatus.COMPLETED | TripStatus.CANCELLED,
    options: {
      actor: 'driver' | 'admin';
      forceCancelUndelivered?: boolean;
    },
  ): Promise<TripDocument | null> {
    // Same __v lock as accept/deliver, so a close can't race a request write.
    const lock = await this.trips.collection.updateOne(
      { _id: trip._id },
      { $inc: { __v: 1 } },
      { session },
    );
    if (lock.matchedCount !== 1) {
      throw businessError(
        HttpStatus.NOT_FOUND,
        ErrorCode.TRIP_NOT_FOUND,
        'Trip not found',
      );
    }

    const open = await this.requests
      .find({
        tripId: trip._id,
        status: { $in: [RequestStatus.PENDING, RequestStatus.ACCEPTED] },
      })
      .select('_id status')
      .session(session)
      .exec();
    const pendingIds = open
      .filter((request) => request.status === RequestStatus.PENDING)
      .map((request) => request._id);
    const acceptedIds = open
      .filter((request) => request.status === RequestStatus.ACCEPTED)
      .map((request) => request._id);

    // Admins may always cancel accepted requests; completing only with force.
    const cancelAccepted =
      options.actor === 'admin' &&
      (target === TripStatus.CANCELLED ||
        options.forceCancelUndelivered === true);
    if (acceptedIds.length > 0 && !cancelAccepted) {
      throw businessError(
        HttpStatus.CONFLICT,
        options.actor === 'driver' && target === TripStatus.CANCELLED
          ? ErrorCode.TRIP_HAS_ACCEPTED_REQUESTS
          : ErrorCode.TRIP_HAS_UNDELIVERED_REQUESTS,
        options.actor === 'driver' && target === TripStatus.CANCELLED
          ? 'Cannot cancel a trip with accepted requests'
          : 'Cannot complete a trip with undelivered requests',
      );
    }

    if (pendingIds.length > 0) {
      await this.requests
        .updateMany(
          { _id: { $in: pendingIds }, status: RequestStatus.PENDING },
          { $set: { status: RequestStatus.REJECTED } },
          { session },
        )
        .exec();
      await this.loads
        .updateMany(
          { activeRequestId: { $in: pendingIds } },
          { $set: { status: LoadStatus.OPEN, activeRequestId: null } },
          { session },
        )
        .exec();
    }
    if (acceptedIds.length > 0) {
      await this.requests
        .updateMany(
          { _id: { $in: acceptedIds }, status: RequestStatus.ACCEPTED },
          {
            $set: {
              status: RequestStatus.CANCELLED,
              cancelledBy: 'admin',
              cancelledAt: new Date(),
              deliveryCode: null,
              deliveryAttempts: 0,
              deliveryAttemptsWindowStart: null,
            },
          },
          { session },
        )
        .exec();
      await this.loads
        .updateMany(
          { activeRequestId: { $in: acceptedIds } },
          { $set: { status: LoadStatus.OPEN, activeRequestId: null } },
          { session },
        )
        .exec();
    }

    return this.trips
      .findOneAndUpdate(
        { _id: trip._id, status: trip.status },
        { $set: { status: target } },
        { new: true, session },
      )
      .exec();
  }

  private async findTrip(id: string): Promise<TripDocument> {
    const trip = await this.trips.findById(toObjectId(id)).exec();
    if (!trip) {
      throw businessError(
        HttpStatus.NOT_FOUND,
        ErrorCode.TRIP_NOT_FOUND,
        'Trip not found',
      );
    }
    return trip;
  }

  /**
   * Builds the contract's Trip shape for many trips with one query per
   * collection. `includeDriverPhone` is the admin variant (contract 5.11):
   * the driver's phone is filled instead of always null.
   */
  async serializeTrips(
    trips: TripDocument[],
    options: { includeDriverPhone?: boolean } = {},
  ): Promise<TripResponse[]> {
    if (trips.length === 0) {
      return [];
    }
    const [requests, cities, trucks, drivers] = await Promise.all([
      this.requests
        .find({
          tripId: { $in: trips.map((trip) => trip._id) },
          status: { $in: CAPACITY_RESERVING_STATUSES },
        })
        .select('tripId pickupOrder dropoffOrder weightKg status')
        .exec(),
      this.cities.find().exec(),
      this.trucks
        .find({ _id: { $in: trips.map((trip) => trip.truckId) } })
        .exec(),
      this.users
        .find({ _id: { $in: trips.map((trip) => trip.driverId) } })
        .select(options.includeDriverPhone ? 'name phone ratingAvg ratingCount' : 'name ratingAvg ratingCount')
        .exec(),
    ]);

    const cityName = new Map(
      cities.map((city) => [city._id.toString(), city.name]),
    );
    const truckById = new Map(
      trucks.map((truck) => [truck._id.toString(), truck]),
    );
    const driverById = new Map(
      drivers.map((driver) => [driver._id.toString(), driver]),
    );

    return trips.map((trip) => {
      const stops = [...trip.stops].sort((a, b) => a.order - b.order);
      const segments = computeSegments(
        trip.capacityKg,
        stops.length,
        requests
          .filter(
            (request) => request.tripId.toString() === trip._id.toString(),
          )
          .map((request) => ({
            pickupOrder: request.pickupOrder,
            dropoffOrder: request.dropoffOrder,
            weightKg: request.weightKg,
            status: request.status,
          })),
      );
      const driver = driverById.get(trip.driverId.toString());
      const truck = truckById.get(trip.truckId.toString());
      const nameOf = (index: number) =>
        cityName.get(stops[index]?.cityId.toString() ?? '') ?? null;
      if (stops.length < 2) {
        throw new InternalServerErrorException(
          `Trip ${trip._id.toString()} has fewer than two stops`,
        );
      }

      return {
        id: trip._id.toString(),
        status: trip.status,
        driver: {
          id: trip.driverId.toString(),
          name: driver?.name ?? null,
          phone: options.includeDriverPhone
            ? (driver?.phone ?? null)
            : null,
          ratingAvg: driver?.ratingAvg ?? null,
          ratingCount: driver?.ratingCount ?? 0,
        },
        truck: truck ? serializeTruck(truck) : null,
        capacityKg: trip.capacityKg,
        pricePerKg: trip.pricePerKg,
        stops: stops.map((stop) => ({
          id: stop._id.toString(),
          order: stop.order,
          cityId: stop.cityId.toString(),
          cityName: cityName.get(stop.cityId.toString()) ?? null,
          expectedTime: stop.expectedTime,
        })),
        segments: segments.map((segment) => ({
          ...segment,
          fromCityName: nameOf(segment.fromOrder),
          toCityName: nameOf(segment.toOrder),
        })),
        originCityId: trip.originCityId.toString(),
        destinationCityId: trip.destinationCityId.toString(),
        departureTime: trip.departureTime,
        returnOfTripId: trip.returnOfTripId?.toString() ?? null,
        createdAt: trip.get('createdAt') as Date,
        updatedAt: trip.get('updatedAt') as Date,
      };
    });
  }
}

function toObjectId(id: string): Types.ObjectId {
  if (!Types.ObjectId.isValid(id)) {
    throw businessError(
      HttpStatus.BAD_REQUEST,
      ErrorCode.INVALID_ID,
      'Invalid id',
    );
  }
  return new Types.ObjectId(id);
}

function invalidTransition(from: TripStatus, to: TripStatus) {
  return businessError(
    HttpStatus.CONFLICT,
    ErrorCode.INVALID_STATUS_TRANSITION,
    `A trip can't go from ${from} to ${to}`,
  );
}

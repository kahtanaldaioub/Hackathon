import {
  BadRequestException,
  HttpStatus,
  InternalServerErrorException,
  Injectable,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Types, type ClientSession, type Model } from 'mongoose';
import { businessError, ErrorCode } from '../common/errors.js';
import {
  computeSegments,
  remainingCapacityBetween,
  type SegmentLoad,
} from '../common/capacity.js';
import {
  CAPACITY_RESERVING_STATUSES,
  LoadStatus,
  TripStatus,
} from '../database/enums.js';
import { City } from '../database/schemas/city.schema.js';
import { Load, type LoadDocument } from '../database/schemas/load.schema.js';
import { TransportRequest } from '../database/schemas/request.schema.js';
import { Trip, type TripDocument } from '../database/schemas/trip.schema.js';
import { Truck, type TruckDocument } from '../database/schemas/truck.schema.js';
import { User, UserRole, type UserDocument } from '../users/schemas/user.schema.js';
import { CreateLoadDto } from './dto/create-load.dto.js';

export interface LoadResponse {
  [key: string]: unknown;
  owner: Record<string, unknown> | null;
  pickupCityName: string | null;
  dropoffCityName: string | null;
}

export interface MatchResponse {
  trip: Record<string, unknown>;
  pickupStop: StopResponse;
  dropoffStop: StopResponse;
  remainingCapacityKg: number;
  pricePerKg: number;
  totalPrice: number;
  isReturnTrip: boolean;
}

export interface StopResponse extends Record<string, unknown> {
  expectedTime: Date;
}

@Injectable()
export class LoadsService {
  constructor(
    @InjectModel(Load.name) private readonly loads: Model<Load>,
    @InjectModel(City.name) private readonly cities: Model<City>,
    @InjectModel(Trip.name) private readonly trips: Model<Trip>,
    @InjectModel(TransportRequest.name)
    private readonly requests: Model<TransportRequest>,
    @InjectModel(User.name) private readonly users: Model<User>,
    @InjectModel(Truck.name) private readonly trucks: Model<Truck>,
  ) {}

  async create(ownerId: string, dto: CreateLoadDto): Promise<LoadResponse> {
    if (dto.pickupCityId === dto.dropoffCityId) {
      throw new BadRequestException('Pickup and dropoff cities must differ');
    }

    const cityIds = [
      new Types.ObjectId(dto.pickupCityId),
      new Types.ObjectId(dto.dropoffCityId),
    ];
    const foundCities = await this.cities
      .find({ _id: { $in: cityIds } })
      .exec();
    if (foundCities.length !== cityIds.length) {
      throw new BadRequestException('Pickup and dropoff cities must exist');
    }

    const load = await this.loads.create({
      ownerId: new Types.ObjectId(ownerId),
      productType: dto.productType,
      weightKg: dto.weightKg,
      pickupCityId: cityIds[0],
      dropoffCityId: cityIds[1],
      readyTime: new Date(dto.readyTime),
      notes: dto.notes ?? null,
      status: LoadStatus.OPEN,
    });
    return (await this.serializeLoads([load]))[0]!;
  }

  async findMine(
    ownerId: string,
    status?: LoadStatus,
  ): Promise<LoadResponse[]> {
    const filter: { ownerId: Types.ObjectId; status?: LoadStatus } = {
      ownerId: toObjectId(ownerId),
    };
    if (status !== undefined) {
      filter.status = status;
    }
    const loads = await this.loads.find(filter).sort({ createdAt: -1 }).exec();
    return this.serializeLoads(loads);
  }

  async findOne(ownerId: string, id: string): Promise<LoadResponse> {
    const load = await this.findOwnedLoad(ownerId, id);
    return (await this.serializeLoads([load]))[0]!;
  }

  /**
   * Contract 5.5 `POST /loads/:id/cancel`. Shared with the admin module
   * (5.11): admins pass `role: UserRole.ADMIN` to skip the ownership check.
   * One guarded write — `{ status: 'open', activeRequestId: null }` — so a
   * concurrent `POST /requests` either wins the load first (we get
   * LOAD_HAS_ACTIVE_REQUEST) or loses to us (it gets the same error).
   */
  async cancelLoad(
    loadId: string,
    actor: { id: string; role: UserRole },
    session?: ClientSession,
  ): Promise<LoadResponse> {
    const objectId = toObjectId(loadId);
    const loadQuery = this.loads.findById(objectId);
    const load = await (session ? loadQuery.session(session) : loadQuery).exec();
    if (!load) {
      throw businessError(
        HttpStatus.NOT_FOUND,
        ErrorCode.LOAD_NOT_FOUND,
        'Load not found',
      );
    }
    if (actor.role !== UserRole.ADMIN && load.ownerId.toString() !== actor.id) {
      throw businessError(
        HttpStatus.FORBIDDEN,
        ErrorCode.LOAD_NOT_YOURS,
        'Load does not belong to you',
      );
    }

    const filter = {
      _id: load._id,
      status: LoadStatus.OPEN,
      activeRequestId: null,
    };
    const update = { $set: { status: LoadStatus.CANCELLED } };
    const result = session
      ? await this.loads.updateOne(filter, update, { session }).exec()
      : await this.loads.updateOne(filter, update).exec();

    if (result.modifiedCount !== 1) {
      const freshQuery = this.loads.findById(objectId);
      const fresh = await (session
        ? freshQuery.session(session)
        : freshQuery
      ).exec();
      if (fresh?.status === LoadStatus.OPEN && fresh.activeRequestId) {
        throw businessError(
          HttpStatus.CONFLICT,
          ErrorCode.LOAD_HAS_ACTIVE_REQUEST,
          'Load has an active request',
        );
      }
      throw businessError(
        HttpStatus.CONFLICT,
        ErrorCode.INVALID_STATUS_TRANSITION,
        'Only an open load with no active request can be cancelled',
      );
    }

    const cancelledQuery = this.loads.findById(objectId);
    const cancelled = await (session
      ? cancelledQuery.session(session)
      : cancelledQuery
    ).exec();
    return (await this.serializeLoads(cancelled ? [cancelled] : []))[0]!;
  }

  async findMatches(ownerId: string, id: string): Promise<MatchResponse[]> {
    const load = await this.findOwnedLoad(ownerId, id);
    if (load.status !== LoadStatus.OPEN) {
      throw businessError(
        HttpStatus.CONFLICT,
        ErrorCode.LOAD_NOT_OPEN,
        'Load is not open',
      );
    }

    const trips = await this.trips
      .find({ status: TripStatus.SCHEDULED })
      .exec();
    const tripsNotOwned = trips.filter(
      (trip) => trip.driverId.toString() !== load.ownerId.toString(),
    );
    if (tripsNotOwned.length === 0) {
      return [];
    }

    const tripIds = tripsNotOwned.map((trip) => trip._id);
    const [capacityRequests, allCities, drivers, trucks] = await Promise.all([
      this.requests
        .find({
          tripId: { $in: tripIds },
          status: { $in: CAPACITY_RESERVING_STATUSES },
        })
        .exec(),
      this.cities.find().exec(),
      this.users
        .find({ _id: { $in: tripsNotOwned.map((trip) => trip.driverId) } })
        .select('name ratingAvg ratingCount')
        .exec(),
      this.trucks
        .find({ _id: { $in: tripsNotOwned.map((trip) => trip.truckId) } })
        .select('type capacityKg plateNumber')
        .exec(),
    ]);

    const cityById = new Map(
      allCities.map((city) => [city._id.toString(), city.name]),
    );
    const driverById = new Map(
      drivers.map((driver) => [driver._id.toString(), driver]),
    );
    const truckById = new Map(
      trucks.map((truck) => [truck._id.toString(), truck]),
    );
    const requestsByTrip = new Map<string, typeof capacityRequests>();
    for (const request of capacityRequests) {
      const key = request.tripId.toString();
      const grouped = requestsByTrip.get(key) ?? [];
      grouped.push(request);
      requestsByTrip.set(key, grouped);
    }

    const matches: MatchResponse[] = [];
    for (const trip of tripsNotOwned) {
      const tripRequests = requestsByTrip.get(trip._id.toString()) ?? [];
      const segments = computeSegments(
        trip.capacityKg,
        trip.stops.length,
        tripRequests.map((request) => ({
          pickupOrder: request.pickupOrder,
          dropoffOrder: request.dropoffOrder,
          weightKg: request.weightKg,
          status: request.status,
        })),
      );
      const pair = findMatchingStops(trip, load, segments);
      if (!pair) {
        continue;
      }

      const driver = driverById.get(trip.driverId.toString());
      const truck = truckById.get(trip.truckId.toString());
      if (!driver || !truck) {
        throw new InternalServerErrorException(
          `Trip ${trip._id.toString()} is missing its driver or truck`,
        );
      }

      matches.push({
        trip: serializeTrip(trip, driver, truck, cityById, segments),
        pickupStop: serializeStop(pair.pickupStop, cityById),
        dropoffStop: serializeStop(pair.dropoffStop, cityById),
        remainingCapacityKg: pair.remainingCapacityKg,
        pricePerKg: trip.pricePerKg,
        totalPrice: trip.pricePerKg * load.weightKg,
        isReturnTrip: Boolean(trip.returnOfTripId),
      });
    }

    return matches.sort(
      (a, b) =>
        a.totalPrice - b.totalPrice ||
        a.pickupStop.expectedTime.getTime() -
          b.pickupStop.expectedTime.getTime(),
    );
  }

  private async findOwnedLoad(
    ownerId: string,
    id: string,
  ): Promise<LoadDocument> {
    const load = await this.loads.findById(toObjectId(id)).exec();
    if (!load) {
      throw businessError(
        HttpStatus.NOT_FOUND,
        ErrorCode.LOAD_NOT_FOUND,
        'Load not found',
      );
    }
    if (load.ownerId.toString() !== ownerId) {
      throw businessError(
        HttpStatus.FORBIDDEN,
        ErrorCode.LOAD_NOT_YOURS,
        'Load does not belong to you',
      );
    }
    return load;
  }

  /** Shared by the shipper endpoints and the admin module (contract 5.11). */
  async serializeLoads(loads: LoadDocument[]): Promise<LoadResponse[]> {
    if (loads.length === 0) {
      return [];
    }
    const [owners, cities] = await Promise.all([
      this.users
        .find({ _id: { $in: loads.map((load) => load.ownerId) } })
        .select('name ratingAvg ratingCount')
        .exec(),
      this.cities
        .find({
          _id: {
            $in: loads.flatMap((load) => [
              load.pickupCityId,
              load.dropoffCityId,
            ]),
          },
        })
        .exec(),
    ]);
    const ownerById = new Map(
      owners.map((owner) => [owner._id.toString(), owner]),
    );
    const cityById = new Map(
      cities.map((city) => [city._id.toString(), city.name]),
    );

    return loads.map((load) => {
      const { ownerId: _ownerId, ...body } = load.toJSON();
      const owner = ownerById.get(load.ownerId.toString());
      return {
        ...body,
        owner: owner
          ? {
              id: owner._id.toString(),
              name: owner.name,
              phone: null,
              ratingAvg: owner.ratingAvg,
              ratingCount: owner.ratingCount,
            }
          : null,
        pickupCityName: cityById.get(load.pickupCityId.toString()) ?? null,
        dropoffCityName: cityById.get(load.dropoffCityId.toString()) ?? null,
      };
    });
  }
}

function toObjectId(id: string): Types.ObjectId {
  if (!Types.ObjectId.isValid(id)) {
    throw businessError(
      HttpStatus.BAD_REQUEST,
      ErrorCode.INVALID_ID,
      'Invalid load id',
    );
  }
  return new Types.ObjectId(id);
}

function findMatchingStops(
  trip: TripDocument,
  load: LoadDocument,
  segments: readonly SegmentLoad[],
): {
  pickupStop: TripDocument['stops'][number];
  dropoffStop: TripDocument['stops'][number];
  remainingCapacityKg: number;
} | null {
  const stops = [...trip.stops].sort((a, b) => a.order - b.order);
  const pickupStops = stops.filter(
    (stop) => stop.cityId.toString() === load.pickupCityId.toString(),
  );
  const dropoffStops = stops.filter(
    (stop) => stop.cityId.toString() === load.dropoffCityId.toString(),
  );
  const candidates = pickupStops
    .flatMap((pickupStop) =>
      dropoffStops
        .filter(
          (dropoffStop) =>
            pickupStop.order < dropoffStop.order &&
            pickupStop.expectedTime >= load.readyTime,
        )
        .map((dropoffStop) => ({
          pickupStop,
          dropoffStop,
          remainingCapacityKg: remainingCapacityBetween(
            segments,
            pickupStop.order,
            dropoffStop.order,
          ),
        })),
    )
    .filter((pair) => pair.remainingCapacityKg >= load.weightKg)
    .sort(
      (a, b) =>
        a.pickupStop.expectedTime.getTime() -
          b.pickupStop.expectedTime.getTime() ||
        a.pickupStop.order - b.pickupStop.order,
    );
  return candidates[0] ?? null;
}

function serializeTrip(
  trip: TripDocument,
  driver: UserDocument,
  truck: TruckDocument,
  cityById: ReadonlyMap<string, string>,
  segments: readonly SegmentLoad[],
): Record<string, unknown> {
  const stops = [...trip.stops].sort((a, b) => a.order - b.order);
  return {
    id: trip._id.toString(),
    status: trip.status,
    driver: {
      id: trip.driverId.toString(),
      name: driver.name,
      phone: null,
      ratingAvg: driver.ratingAvg,
      ratingCount: driver.ratingCount,
    },
    truck: {
      id: trip.truckId.toString(),
      type: truck.type,
      capacityKg: truck.capacityKg,
      plateNumber: truck.plateNumber,
    },
    capacityKg: trip.capacityKg,
    pricePerKg: trip.pricePerKg,
    stops: stops.map((stop) => serializeStop(stop, cityById)),
    segments: segments.map((segment) => ({
      ...segment,
      fromCityName:
        cityById.get(stops[segment.fromOrder]!.cityId.toString()) ?? null,
      toCityName:
        cityById.get(stops[segment.toOrder]!.cityId.toString()) ?? null,
    })),
    originCityId: trip.originCityId.toString(),
    destinationCityId: trip.destinationCityId.toString(),
    departureTime: trip.departureTime,
    returnOfTripId: trip.returnOfTripId?.toString() ?? null,
    createdAt: trip.get('createdAt'),
    updatedAt: trip.get('updatedAt'),
  };
}

function serializeStop(
  stop: TripDocument['stops'][number],
  cityById: ReadonlyMap<string, string>,
): StopResponse {
  return {
    id: stop._id.toString(),
    order: stop.order,
    cityId: stop.cityId.toString(),
    cityName: cityById.get(stop.cityId.toString()) ?? null,
    expectedTime: stop.expectedTime,
  };
}

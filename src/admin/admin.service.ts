import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Types, type Model } from 'mongoose';
import { paginate, type PaginatedResult } from '../common/pagination.js';
import { businessError, ErrorCode } from '../common/errors.js';
import {
  LoadStatus,
  RequestStatus,
  TripStatus,
} from '../database/enums.js';
import { City } from '../database/schemas/city.schema.js';
import { Load } from '../database/schemas/load.schema.js';
import { Rating } from '../database/schemas/rating.schema.js';
import { TransportRequest } from '../database/schemas/request.schema.js';
import { Trip } from '../database/schemas/trip.schema.js';
import { User, UserRole, type UserDocument } from '../users/schemas/user.schema.js';
import { LoadsService, type LoadResponse } from '../loads/loads.service.js';
import {
  RequestsService,
  type RequestResponse,
} from '../requests/requests.service.js';
import type { CorridorStats } from '../stats/corridor-stats.js';
import { StatsService } from '../stats/stats.service.js';
import type { TripResponse } from '../trips/trips.service.js';
import { TripsService } from '../trips/trips.service.js';
import type {
  AdminLoadsQueryDto,
  AdminRatingsQueryDto,
  AdminRequestsQueryDto,
  AdminTripsQueryDto,
  AdminUsersQueryDto,
} from './dto/admin-query.dto.js';

/** Contract 5.11 `AdminUser`. */
export interface AdminUser {
  id: string;
  email: string;
  role: UserRole;
  name: string;
  phone: string | null;
  isActive: boolean;
  ratingAvg: number | null;
  ratingCount: number;
  createdAt: Date;
  updatedAt: Date;
}

/** Contract 5.11 `GET /admin/overview` response. */
export interface AdminOverview {
  users: { shipper: number; driver: number; admin: number; disabled: number };
  trips: Record<TripStatus, number>;
  loads: Record<LoadStatus, number>;
  requests: Record<RequestStatus, number>;
  stuck: {
    acceptedOnDepartedTrips: number;
    tripsInProgressOver24h: number;
    lockedDeliveries: number;
    openLoadsOlderThan7Days: number;
  };
  stats: CorridorStats;
}

/** Contract 5.11 `GET /admin/ratings` entry. */
export interface AdminRating {
  id: string;
  requestId: string;
  fromUser: { id: string; name: string; role: UserRole } | null;
  toUser: { id: string; name: string; role: UserRole } | null;
  score: number;
  comment: string | null;
  createdAt: Date;
}

const HOUR_MS = 3_600_000;
const DELIVERY_LOCK_WINDOW_MS = 15 * 60 * 1000;

@Injectable()
export class AdminService {
  constructor(
    @InjectModel(User.name) private readonly users: Model<User>,
    @InjectModel(Trip.name) private readonly trips: Model<Trip>,
    @InjectModel(Load.name) private readonly loads: Model<Load>,
    @InjectModel(TransportRequest.name)
    private readonly requests: Model<TransportRequest>,
    @InjectModel(Rating.name) private readonly ratings: Model<Rating>,
    @InjectModel(City.name) private readonly cities: Model<City>,
    private readonly tripsService: TripsService,
    private readonly loadsService: LoadsService,
    private readonly requestsService: RequestsService,
    private readonly statsService: StatsService,
  ) {}

  /** GET /admin/overview — counts plus the stuck-ops block and corridor stats. */
  async overview(): Promise<AdminOverview> {
    const now = new Date();
    const [
      shipperUsers,
      driverUsers,
      adminUsers,
      disabledUsers,
      scheduledTrips,
      inProgressTrips,
      completedTrips,
      cancelledTrips,
      openLoads,
      matchedLoads,
      deliveredLoads,
      cancelledLoads,
      pendingRequests,
      acceptedRequests,
      rejectedRequests,
      deliveredRequests,
      cancelledRequests,
      stats,
    ] = await Promise.all([
      this.users.countDocuments({ role: UserRole.SHIPPER }).exec(),
      this.users.countDocuments({ role: UserRole.DRIVER }).exec(),
      this.users.countDocuments({ role: UserRole.ADMIN }).exec(),
      this.users.countDocuments({ isActive: false }).exec(),
      this.trips.countDocuments({ status: TripStatus.SCHEDULED }).exec(),
      this.trips
        .countDocuments({ status: TripStatus.IN_PROGRESS })
        .exec(),
      this.trips.countDocuments({ status: TripStatus.COMPLETED }).exec(),
      this.trips.countDocuments({ status: TripStatus.CANCELLED }).exec(),
      this.loads.countDocuments({ status: LoadStatus.OPEN }).exec(),
      this.loads.countDocuments({ status: LoadStatus.MATCHED }).exec(),
      this.loads.countDocuments({ status: LoadStatus.DELIVERED }).exec(),
      this.loads.countDocuments({ status: LoadStatus.CANCELLED }).exec(),
      this.requests
        .countDocuments({ status: RequestStatus.PENDING })
        .exec(),
      this.requests
        .countDocuments({ status: RequestStatus.ACCEPTED })
        .exec(),
      this.requests
        .countDocuments({ status: RequestStatus.REJECTED })
        .exec(),
      this.requests
        .countDocuments({ status: RequestStatus.DELIVERED })
        .exec(),
      this.requests
        .countDocuments({ status: RequestStatus.CANCELLED })
        .exec(),
      this.statsService.corridor(),
    ]);

    const [acceptedOnDepartedTrips, tripsInProgressOver24h, lockedDeliveries, openLoadsOlderThan7Days] =
      await Promise.all([
        this.countAcceptedOnDepartedTrips(now),
        this.trips
          .countDocuments({
            status: TripStatus.IN_PROGRESS,
            departureTime: { $lt: new Date(now.getTime() - 24 * HOUR_MS) },
          })
          .exec(),
        this.requests
          .countDocuments({
            status: RequestStatus.ACCEPTED,
            deliveryAttempts: { $gte: 5 },
            deliveryAttemptsWindowStart: {
              $gte: new Date(now.getTime() - DELIVERY_LOCK_WINDOW_MS),
            },
          })
          .exec(),
        this.loads
          .countDocuments({
            status: LoadStatus.OPEN,
            createdAt: { $lt: new Date(now.getTime() - 7 * 24 * HOUR_MS) },
          })
          .exec(),
      ]);

    return {
      users: {
        shipper: shipperUsers,
        driver: driverUsers,
        admin: adminUsers,
        disabled: disabledUsers,
      },
      trips: {
        [TripStatus.SCHEDULED]: scheduledTrips,
        [TripStatus.IN_PROGRESS]: inProgressTrips,
        [TripStatus.COMPLETED]: completedTrips,
        [TripStatus.CANCELLED]: cancelledTrips,
      },
      loads: {
        [LoadStatus.OPEN]: openLoads,
        [LoadStatus.MATCHED]: matchedLoads,
        [LoadStatus.DELIVERED]: deliveredLoads,
        [LoadStatus.CANCELLED]: cancelledLoads,
      },
      requests: {
        [RequestStatus.PENDING]: pendingRequests,
        [RequestStatus.ACCEPTED]: acceptedRequests,
        [RequestStatus.REJECTED]: rejectedRequests,
        [RequestStatus.DELIVERED]: deliveredRequests,
        [RequestStatus.CANCELLED]: cancelledRequests,
      },
      stuck: {
        acceptedOnDepartedTrips,
        tripsInProgressOver24h,
        lockedDeliveries,
        openLoadsOlderThan7Days,
      },
      stats,
    };
  }

  /** Accepted requests whose trip is gone, not scheduled, or past departure. */
  private async countAcceptedOnDepartedTrips(now: Date): Promise<number> {
    const accepted = await this.requests
      .find({ status: RequestStatus.ACCEPTED })
      .select('tripId')
      .exec();
    if (accepted.length === 0) {
      return 0;
    }
    const tripIds = [
      ...new Set(accepted.map((request) => request.tripId.toString())),
    ].map((id) => new Types.ObjectId(id));
    const trips = await this.trips
      .find({ _id: { $in: tripIds } })
      .select('status departureTime')
      .exec();
    const tripById = new Map(
      trips.map((trip) => [trip._id.toString(), trip]),
    );
    return accepted.filter((request) => {
      const trip = tripById.get(request.tripId.toString());
      return (
        !trip ||
        trip.status !== TripStatus.SCHEDULED ||
        trip.departureTime <= now
      );
    }).length;
  }

  async listUsers(
    query: AdminUsersQueryDto,
  ): Promise<PaginatedResult<AdminUser>> {
    const filter: Record<string, unknown> = {};
    if (query.role) {
      filter.role = query.role;
    }
    if (query.isActive === 'true') {
      // Legacy documents may lack the field; only an explicit false disables.
      filter.isActive = { $ne: false };
    } else if (query.isActive === 'false') {
      filter.isActive = false;
    }
    if (query.q) {
      filter.$or = textSearch(query.q, ['name', 'email']);
    }
    const [items, total] = await Promise.all([
      this.users
        .find(filter)
        .sort({ createdAt: -1 })
        .skip((query.page - 1) * query.limit)
        .limit(query.limit)
        .exec(),
      this.users.countDocuments(filter).exec(),
    ]);
    return paginate(items.map(toAdminUser), total, query);
  }

  async getUser(id: string): Promise<AdminUser> {
    const user = await this.users.findById(toObjectId(id)).exec();
    if (!user) {
      throw notFound(ErrorCode.USER_NOT_FOUND, 'User not found');
    }
    return toAdminUser(user);
  }

  async listTrips(
    query: AdminTripsQueryDto,
  ): Promise<PaginatedResult<TripResponse>> {
    const filter: Record<string, unknown> = {};
    if (query.status) {
      filter.status = query.status;
    }
    if (query.driverId) {
      filter.driverId = toObjectId(query.driverId);
    }
    if (query.q) {
      const cityIds = await this.matchingCityIds(query.q);
      if (cityIds.length === 0) {
        return paginate([], 0, query);
      }
      filter['stops.cityId'] = { $in: cityIds };
    }
    const [trips, total] = await Promise.all([
      this.trips
        .find(filter)
        .sort({ departureTime: -1 })
        .skip((query.page - 1) * query.limit)
        .limit(query.limit)
        .exec(),
      this.trips.countDocuments(filter).exec(),
    ]);
    const items = await this.tripsService.serializeTrips(trips, {
      includeDriverPhone: true,
    });
    return paginate(items, total, query);
  }

  /** The trip plus every request on it, any status (contract 5.11). */
  async getTrip(id: string): Promise<TripResponse & { requests: RequestResponse[] }> {
    const trip = await this.trips.findById(toObjectId(id)).exec();
    if (!trip) {
      throw notFound(ErrorCode.TRIP_NOT_FOUND, 'Trip not found');
    }
    const [serialized, requests] = await Promise.all([
      this.tripsService.serializeTrips([trip], { includeDriverPhone: true }),
      this.requests.find({ tripId: trip._id }).exec(),
    ]);
    return {
      ...serialized[0]!,
      requests: await this.requestsService.adminSerialize(requests),
    };
  }

  async listLoads(
    query: AdminLoadsQueryDto,
  ): Promise<PaginatedResult<LoadResponse>> {
    const filter: Record<string, unknown> = {};
    if (query.status) {
      filter.status = query.status;
    }
    if (query.ownerId) {
      filter.ownerId = toObjectId(query.ownerId);
    }
    if (query.q) {
      filter.$or = textSearch(query.q, ['productType', 'notes']);
    }
    const [loads, total] = await Promise.all([
      this.loads
        .find(filter)
        .sort({ createdAt: -1 })
        .skip((query.page - 1) * query.limit)
        .limit(query.limit)
        .exec(),
      this.loads.countDocuments(filter).exec(),
    ]);
    const items = await this.loadsService.serializeLoads(loads);
    return paginate(items, total, query);
  }

  async getLoad(id: string): Promise<LoadResponse> {
    const load = await this.loads.findById(toObjectId(id)).exec();
    if (!load) {
      throw notFound(ErrorCode.LOAD_NOT_FOUND, 'Load not found');
    }
    return (await this.loadsService.serializeLoads([load]))[0]!;
  }

  async listRequests(
    query: AdminRequestsQueryDto,
  ): Promise<PaginatedResult<RequestResponse>> {
    const filter: Record<string, unknown> = {};
    if (query.status) {
      filter.status = query.status;
    }
    if (query.tripId) {
      filter.tripId = toObjectId(query.tripId);
    }
    if (query.loadId) {
      filter.loadId = toObjectId(query.loadId);
    }
    if (query.locked === 'true') {
      // Same window the deliver endpoint enforces (requests.service).
      filter.status = RequestStatus.ACCEPTED;
      filter.deliveryAttempts = { $gte: 5 };
      filter.deliveryAttemptsWindowStart = {
        $gte: new Date(Date.now() - DELIVERY_LOCK_WINDOW_MS),
      };
    }
    const [requests, total] = await Promise.all([
      this.requests
        .find(filter)
        .sort({ createdAt: -1 })
        .skip((query.page - 1) * query.limit)
        .limit(query.limit)
        .exec(),
      this.requests.countDocuments(filter).exec(),
    ]);
    const items = await this.requestsService.adminSerialize(requests);
    return paginate(items, total, query);
  }

  async getRequest(id: string): Promise<RequestResponse> {
    return this.requestsService.adminFindOne(id);
  }

  async listRatings(
    query: AdminRatingsQueryDto,
  ): Promise<PaginatedResult<AdminRating>> {
    const filter: Record<string, unknown> = {};
    if (query.requestId) {
      filter.requestId = toObjectId(query.requestId);
    }
    if (query.fromUserId) {
      filter.fromUserId = toObjectId(query.fromUserId);
    }
    if (query.toUserId) {
      filter.toUserId = toObjectId(query.toUserId);
    }
    const [ratings, total] = await Promise.all([
      this.ratings
        .find(filter)
        .sort({ createdAt: -1 })
        .skip((query.page - 1) * query.limit)
        .limit(query.limit)
        .exec(),
      this.ratings.countDocuments(filter).exec(),
    ]);
    const userIds = [
      ...new Set(
        ratings.flatMap((rating) => [
          rating.fromUserId.toString(),
          rating.toUserId.toString(),
        ]),
      ),
    ].map((id) => new Types.ObjectId(id));
    const users = userIds.length
      ? await this.users
          .find({ _id: { $in: userIds } })
          .select('name role')
          .exec()
      : [];
    const userById = new Map(users.map((user) => [user._id.toString(), user]));
    const items: AdminRating[] = ratings.map((rating) => ({
      id: rating._id.toString(),
      requestId: rating.requestId.toString(),
      fromUser: userSummary(userById.get(rating.fromUserId.toString())),
      toUser: userSummary(userById.get(rating.toUserId.toString())),
      score: rating.score,
      comment: rating.comment ?? null,
      createdAt: rating.get('createdAt') as Date,
    }));
    return paginate(items, total, query);
  }

  /** City ids whose name matches `q`, for the trips text search. */
  private async matchingCityIds(q: string): Promise<Types.ObjectId[]> {
    const cities = await this.cities
      .find({ name: textRegex(q) })
      .select('_id')
      .exec();
    return cities.map((city) => city._id);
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

function notFound(code: ErrorCode, message: string) {
  return businessError(HttpStatus.NOT_FOUND, code, message);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Case-insensitive `$or` regex clauses, one per field. */
function textSearch(q: string, fields: string[]): Record<string, unknown>[] {
  const regex = textRegex(q);
  return fields.map((field) => ({ [field]: regex }));
}

function textRegex(q: string): RegExp {
  return new RegExp(escapeRegExp(q.trim()), 'i');
}

function toAdminUser(user: UserDocument): AdminUser {
  return {
    id: user._id.toString(),
    email: user.email,
    role: user.role,
    name: user.name,
    phone: user.phone ?? null,
    isActive: user.isActive !== false,
    ratingAvg: user.ratingAvg ?? null,
    ratingCount: user.ratingCount ?? 0,
    createdAt: user.get('createdAt') as Date,
    updatedAt: user.get('updatedAt') as Date,
  };
}

function userSummary(user: UserDocument | undefined) {
  return user
    ? { id: user._id.toString(), name: user.name, role: user.role }
    : null;
}

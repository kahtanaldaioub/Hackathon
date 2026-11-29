import {
  HttpStatus,
  Injectable,
  InternalServerErrorException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { timingSafeEqual } from 'node:crypto';
import { Types, type ClientSession, type Model } from 'mongoose';
import {
  computeSegments,
  remainingCapacityBetween,
} from '../common/capacity.js';
import { generateDeliveryCode } from '../common/delivery-code.js';
import { businessError, ErrorCode } from '../common/errors.js';
import {
  CAPACITY_RESERVING_STATUSES,
  LoadStatus,
  RequestStatus,
} from '../database/enums.js';
import { City } from '../database/schemas/city.schema.js';
import { Load } from '../database/schemas/load.schema.js';
import {
  TransportRequest,
  type TransportRequestDocument,
} from '../database/schemas/request.schema.js';
import {
  Trip,
  type Stop,
  type TripDocument,
} from '../database/schemas/trip.schema.js';
import { User, UserRole } from '../users/schemas/user.schema.js';
import type { UpdateRequestDto } from './dto/update-request.dto.js';

type ActionStatus =
  RequestStatus.ACCEPTED | RequestStatus.REJECTED | RequestStatus.CANCELLED;

interface DeliveryFailure {
  status: HttpStatus;
  code: ErrorCode;
  message: string;
}

type DeliveryOutcome =
  { response: RequestResponse } | { failure: DeliveryFailure };

const DELIVERY_ATTEMPT_LIMIT = 5;
const DELIVERY_ATTEMPT_WINDOW_MS = 15 * 60 * 1000;

export interface RequestResponse {
  id: string;
  status: RequestStatus;
  loadId: string;
  tripId: string;
  productType: string;
  weightKg: number;
  pickupStop: Record<string, unknown>;
  dropoffStop: Record<string, unknown>;
  pricePerKg: number;
  totalPrice: number;
  driver: Record<string, unknown>;
  shipper: Record<string, unknown>;
  deliveryCode: string | null;
  acceptedAt: Date | null;
  deliveredAt: Date | null;
  myRating: null;
  createdAt: Date;
  updatedAt: Date;
}

@Injectable()
export class RequestsService {
  constructor(
    @InjectModel(TransportRequest.name)
    private readonly requests: Model<TransportRequest>,
    @InjectModel(Load.name) private readonly loads: Model<Load>,
    @InjectModel(Trip.name) private readonly trips: Model<Trip>,
    @InjectModel(User.name) private readonly users: Model<User>,
    @InjectModel(City.name) private readonly cities: Model<City>,
  ) {}

  update(
    driverId: string,
    id: string,
    status: UpdateRequestDto['status'],
  ): Promise<RequestResponse> {
    return this.transition(driverId, id, UserRole.DRIVER, status);
  }

  cancel(shipperId: string, id: string): Promise<RequestResponse> {
    return this.transition(
      shipperId,
      id,
      UserRole.SHIPPER,
      RequestStatus.CANCELLED,
    );
  }

  async deliver(
    driverId: string,
    id: string,
    deliveryCode: string,
  ): Promise<RequestResponse> {
    const requestId = toObjectId(id);
    const session = await this.requests.db.startSession();
    try {
      let outcome: DeliveryOutcome | undefined;
      await session.withTransaction(async () => {
        outcome = await this.deliverInTransaction(
          session,
          toObjectId(driverId),
          requestId,
          deliveryCode,
        );
      });
      if (!outcome) {
        throw new InternalServerErrorException(
          'Delivery attempt completed without a result',
        );
      }
      if ('failure' in outcome) {
        throw businessError(
          outcome.failure.status,
          outcome.failure.code,
          outcome.failure.message,
        );
      }
      return outcome.response;
    } finally {
      await session.endSession();
    }
  }

  private async transition(
    actorId: string,
    id: string,
    actorRole: UserRole.DRIVER | UserRole.SHIPPER,
    nextStatus: ActionStatus,
  ): Promise<RequestResponse> {
    const requestId = toObjectId(id);
    const session = await this.requests.db.startSession();
    try {
      let response: RequestResponse | undefined;
      await session.withTransaction(async () => {
        response = await this.transitionInTransaction(
          session,
          toObjectId(actorId),
          requestId,
          actorRole,
          nextStatus,
        );
      });
      if (!response) {
        throw new InternalServerErrorException(
          'Request transition completed without a response',
        );
      }
      return response;
    } finally {
      await session.endSession();
    }
  }

  private async transitionInTransaction(
    session: ClientSession,
    actorId: Types.ObjectId,
    requestId: Types.ObjectId,
    actorRole: UserRole.DRIVER | UserRole.SHIPPER,
    nextStatus: ActionStatus,
  ): Promise<RequestResponse> {
    const request = await this.requests
      .findById(requestId)
      .session(session)
      .exec();
    if (!request) {
      throw businessError(
        HttpStatus.NOT_FOUND,
        ErrorCode.REQUEST_NOT_FOUND,
        'Request not found',
      );
    }
    this.assertAuthorized(request, actorId, actorRole);
    if (request.status !== RequestStatus.PENDING) {
      throw businessError(
        HttpStatus.CONFLICT,
        ErrorCode.INVALID_STATUS_TRANSITION,
        'Only pending requests can be updated',
      );
    }

    const load = await this.loads
      .findById(request.loadId)
      .session(session)
      .exec();
    if (!load) {
      throw businessError(
        HttpStatus.NOT_FOUND,
        ErrorCode.LOAD_NOT_FOUND,
        'Load not found',
      );
    }
    if (load.activeRequestId?.toString() !== request._id.toString()) {
      throw businessError(
        HttpStatus.CONFLICT,
        ErrorCode.INVALID_STATUS_TRANSITION,
        'Request is no longer active on its load',
      );
    }

    let trip: TripDocument | null = null;
    if (nextStatus === RequestStatus.ACCEPTED) {
      trip = await this.trips.findById(request.tripId).session(session).exec();
      if (!trip) {
        throw businessError(
          HttpStatus.NOT_FOUND,
          ErrorCode.TRIP_NOT_FOUND,
          'Trip not found',
        );
      }
      await this.lockTripForCapacityCheck(request.tripId, session);
      await this.assertCapacityAvailable(request, trip, session);
    }

    const deliveryCode =
      nextStatus === RequestStatus.ACCEPTED ? generateDeliveryCode() : null;
    const updatedRequest = await this.requests
      .findOneAndUpdate(
        { _id: request._id, status: RequestStatus.PENDING },
        {
          $set: {
            status: nextStatus,
            deliveryCode,
            acceptedAt:
              nextStatus === RequestStatus.ACCEPTED ? new Date() : null,
          },
        },
        { new: true, session },
      )
      .select('+deliveryCode')
      .exec();
    if (!updatedRequest) {
      throw businessError(
        HttpStatus.CONFLICT,
        ErrorCode.INVALID_STATUS_TRANSITION,
        'Request is no longer pending',
      );
    }

    const loadResult = await this.loads
      .updateOne(
        { _id: load._id, activeRequestId: request._id },
        {
          $set: {
            status:
              nextStatus === RequestStatus.ACCEPTED
                ? LoadStatus.MATCHED
                : LoadStatus.OPEN,
            activeRequestId:
              nextStatus === RequestStatus.ACCEPTED ? request._id : null,
          },
        },
        { session },
      )
      .exec();
    if (loadResult.modifiedCount !== 1) {
      throw businessError(
        HttpStatus.CONFLICT,
        ErrorCode.INVALID_STATUS_TRANSITION,
        'Request is no longer active on its load',
      );
    }

    const responseTrip =
      trip ??
      (await this.trips.findById(request.tripId).session(session).exec());
    if (!responseTrip) {
      throw businessError(
        HttpStatus.NOT_FOUND,
        ErrorCode.TRIP_NOT_FOUND,
        'Trip not found',
      );
    }
    return this.serializeRequest(
      updatedRequest,
      responseTrip,
      actorRole,
      session,
    );
  }

  private async deliverInTransaction(
    session: ClientSession,
    driverId: Types.ObjectId,
    requestId: Types.ObjectId,
    deliveryCode: string,
  ): Promise<DeliveryOutcome> {
    const request = await this.requests
      .findById(requestId)
      .select('+deliveryCode +deliveryAttempts +deliveryAttemptsWindowStart')
      .session(session)
      .exec();
    if (!request) {
      throw businessError(
        HttpStatus.NOT_FOUND,
        ErrorCode.REQUEST_NOT_FOUND,
        'Request not found',
      );
    }
    this.assertAuthorized(request, driverId, UserRole.DRIVER);
    if (request.status !== RequestStatus.ACCEPTED) {
      throw businessError(
        HttpStatus.CONFLICT,
        ErrorCode.INVALID_STATUS_TRANSITION,
        'Only accepted requests can be delivered',
      );
    }

    const now = new Date();
    const windowStart =
      request.deliveryAttemptsWindowStart instanceof Date
        ? request.deliveryAttemptsWindowStart
        : null;
    const attemptsSoFar = request.deliveryAttempts ?? 0;
    const inCurrentWindow =
      windowStart !== null &&
      now.getTime() - windowStart.getTime() < DELIVERY_ATTEMPT_WINDOW_MS;
    if (inCurrentWindow && attemptsSoFar >= DELIVERY_ATTEMPT_LIMIT) {
      return {
        failure: {
          status: HttpStatus.TOO_MANY_REQUESTS,
          code: ErrorCode.TOO_MANY_ATTEMPTS,
          message: 'Too many incorrect delivery codes; try again later',
        },
      };
    }

    if (!deliveryCodesEqual(deliveryCode, request.deliveryCode)) {
      const attempts = inCurrentWindow ? attemptsSoFar + 1 : 1;
      const result = await this.requests
        .updateOne(
          { _id: request._id, status: RequestStatus.ACCEPTED },
          {
            $set: {
              deliveryAttempts: attempts,
              deliveryAttemptsWindowStart: inCurrentWindow ? windowStart : now,
            },
          },
          { session },
        )
        .exec();
      if (result.modifiedCount !== 1) {
        throw businessError(
          HttpStatus.CONFLICT,
          ErrorCode.INVALID_STATUS_TRANSITION,
          'Request is no longer accepted',
        );
      }
      return {
        failure: {
          status: HttpStatus.BAD_REQUEST,
          code: ErrorCode.INVALID_DELIVERY_CODE,
          message: 'The delivery code is incorrect',
        },
      };
    }

    const load = await this.loads
      .findById(request.loadId)
      .session(session)
      .exec();
    if (!load) {
      throw businessError(
        HttpStatus.NOT_FOUND,
        ErrorCode.LOAD_NOT_FOUND,
        'Load not found',
      );
    }
    if (load.activeRequestId?.toString() !== request._id.toString()) {
      throw businessError(
        HttpStatus.CONFLICT,
        ErrorCode.INVALID_STATUS_TRANSITION,
        'Request is no longer active on its load',
      );
    }

    const updatedRequest = await this.requests
      .findOneAndUpdate(
        { _id: request._id, status: RequestStatus.ACCEPTED },
        {
          $set: {
            status: RequestStatus.DELIVERED,
            deliveredAt: now,
            deliveryAttempts: 0,
            deliveryAttemptsWindowStart: null,
          },
        },
        { new: true, session },
      )
      .select('+deliveryCode')
      .exec();
    if (!updatedRequest) {
      throw businessError(
        HttpStatus.CONFLICT,
        ErrorCode.INVALID_STATUS_TRANSITION,
        'Request is no longer accepted',
      );
    }

    const loadResult = await this.loads
      .updateOne(
        { _id: load._id, activeRequestId: request._id },
        { $set: { status: LoadStatus.DELIVERED } },
        { session },
      )
      .exec();
    if (loadResult.modifiedCount !== 1) {
      throw businessError(
        HttpStatus.CONFLICT,
        ErrorCode.INVALID_STATUS_TRANSITION,
        'Request is no longer active on its load',
      );
    }

    const trip = await this.trips
      .findById(request.tripId)
      .session(session)
      .exec();
    if (!trip) {
      throw businessError(
        HttpStatus.NOT_FOUND,
        ErrorCode.TRIP_NOT_FOUND,
        'Trip not found',
      );
    }
    return {
      response: await this.serializeRequest(
        updatedRequest,
        trip,
        UserRole.DRIVER,
        session,
      ),
    };
  }

  private assertAuthorized(
    request: TransportRequestDocument,
    actorId: Types.ObjectId,
    actorRole: UserRole.DRIVER | UserRole.SHIPPER,
  ): void {
    const ownsRequest =
      actorRole === UserRole.DRIVER
        ? request.driverId.equals(actorId)
        : request.shipperId.equals(actorId);
    if (!ownsRequest) {
      throw businessError(
        HttpStatus.FORBIDDEN,
        actorRole === UserRole.SHIPPER
          ? ErrorCode.LOAD_NOT_YOURS
          : ErrorCode.FORBIDDEN,
        actorRole === UserRole.SHIPPER
          ? 'Request does not belong to you'
          : 'You are not the driver assigned to this request',
      );
    }
  }

  private async lockTripForCapacityCheck(
    tripId: Types.ObjectId,
    session: ClientSession,
  ): Promise<void> {
    const result = await this.trips.collection.updateOne(
      { _id: tripId },
      { $inc: { __v: 1 } },
      { session },
    );
    if (result.matchedCount !== 1) {
      throw businessError(
        HttpStatus.NOT_FOUND,
        ErrorCode.TRIP_NOT_FOUND,
        'Trip not found',
      );
    }
  }

  private async assertCapacityAvailable(
    request: TransportRequestDocument,
    trip: TripDocument,
    session: ClientSession,
  ): Promise<void> {
    const reservations = await this.requests
      .find({
        tripId: request.tripId,
        status: { $in: CAPACITY_RESERVING_STATUSES },
      })
      .session(session)
      .exec();
    const segments = computeSegments(
      trip.capacityKg,
      trip.stops.length,
      reservations.map((reservation) => ({
        pickupOrder: reservation.pickupOrder,
        dropoffOrder: reservation.dropoffOrder,
        weightKg: reservation.weightKg,
        status: reservation.status,
      })),
    );
    const remainingKg = remainingCapacityBetween(
      segments,
      request.pickupOrder,
      request.dropoffOrder,
    );
    if (remainingKg < request.weightKg) {
      const pickupStop = trip.stops[request.pickupOrder];
      const dropoffStop = trip.stops[request.dropoffOrder];
      const cityIds = [pickupStop?.cityId, dropoffStop?.cityId].filter(
        (cityId): cityId is Types.ObjectId => cityId !== undefined,
      );
      const cities = await this.cities
        .find({ _id: { $in: cityIds } })
        .session(session)
        .exec();
      const names = new Map(
        cities.map((city) => [city._id.toString(), city.name]),
      );
      throw businessError(
        HttpStatus.CONFLICT,
        ErrorCode.CAPACITY_EXCEEDED,
        `Only ${remainingKg} kg left between ${
          pickupStop
            ? (names.get(pickupStop.cityId.toString()) ?? 'pickup')
            : 'pickup'
        } and ${
          dropoffStop
            ? (names.get(dropoffStop.cityId.toString()) ?? 'dropoff')
            : 'dropoff'
        }`,
      );
    }
  }

  private async serializeRequest(
    request: TransportRequestDocument,
    trip: TripDocument,
    actorRole: UserRole.DRIVER | UserRole.SHIPPER,
    session: ClientSession,
  ): Promise<RequestResponse> {
    const [users, cities] = await Promise.all([
      this.users
        .find({ _id: { $in: [request.driverId, request.shipperId] } })
        .select('name phone ratingAvg ratingCount')
        .session(session)
        .exec(),
      this.cities
        .find({
          _id: {
            $in: trip.stops.map((stop) => stop.cityId),
          },
        })
        .session(session)
        .exec(),
    ]);
    const driver = users.find((user) => user._id.equals(request.driverId));
    const shipper = users.find((user) => user._id.equals(request.shipperId));
    if (!driver || !shipper) {
      throw new InternalServerErrorException(
        `Request ${request._id.toString()} is missing its driver or shipper`,
      );
    }
    const pickupStop = trip.stops.find((stop) =>
      stop._id.equals(request.pickupStopId),
    );
    const dropoffStop = trip.stops.find((stop) =>
      stop._id.equals(request.dropoffStopId),
    );
    if (!pickupStop || !dropoffStop) {
      throw new InternalServerErrorException(
        `Request ${request._id.toString()} references a missing trip stop`,
      );
    }
    const cityNames = new Map(
      cities.map((city) => [city._id.toString(), city.name]),
    );
    const showPhone =
      request.status === RequestStatus.ACCEPTED ||
      request.status === RequestStatus.DELIVERED;

    return {
      id: request._id.toString(),
      status: request.status,
      loadId: request.loadId.toString(),
      tripId: request.tripId.toString(),
      productType: request.productType,
      weightKg: request.weightKg,
      pickupStop: serializeStop(pickupStop, cityNames),
      dropoffStop: serializeStop(dropoffStop, cityNames),
      pricePerKg: request.pricePerKg,
      totalPrice: request.totalPrice,
      driver: {
        id: driver._id.toString(),
        name: driver.name,
        phone:
          actorRole === UserRole.SHIPPER && showPhone
            ? (driver.phone ?? null)
            : null,
        ratingAvg: driver.ratingAvg,
        ratingCount: driver.ratingCount,
      },
      shipper: {
        id: shipper._id.toString(),
        name: shipper.name,
        phone:
          actorRole === UserRole.DRIVER && showPhone
            ? (shipper.phone ?? null)
            : null,
        ratingAvg: shipper.ratingAvg,
        ratingCount: shipper.ratingCount,
      },
      deliveryCode:
        actorRole === UserRole.SHIPPER &&
        request.status === RequestStatus.ACCEPTED
          ? request.deliveryCode
          : null,
      acceptedAt: request.acceptedAt,
      deliveredAt: request.deliveredAt,
      myRating: null,
      createdAt: request.get('createdAt') as Date,
      updatedAt: request.get('updatedAt') as Date,
    };
  }
}

function toObjectId(id: string): Types.ObjectId {
  if (!Types.ObjectId.isValid(id)) {
    throw businessError(
      HttpStatus.BAD_REQUEST,
      ErrorCode.INVALID_ID,
      'Invalid request id',
    );
  }
  return new Types.ObjectId(id);
}

function deliveryCodesEqual(
  provided: string,
  stored: string | null | undefined,
): boolean {
  if (!/^\d{6}$/.test(provided) || !stored || !/^\d{6}$/.test(stored)) {
    return false;
  }
  return timingSafeEqual(Buffer.from(provided), Buffer.from(stored));
}

function serializeStop(
  stop: Stop,
  cityNames: ReadonlyMap<string, string>,
): Record<string, unknown> {
  return {
    id: stop._id.toString(),
    order: stop.order,
    cityId: stop.cityId.toString(),
    cityName: cityNames.get(stop.cityId.toString()) ?? null,
    expectedTime: stop.expectedTime,
  };
}

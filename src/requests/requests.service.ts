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
  ACTIVE_REQUEST_STATUSES,
  CAPACITY_RESERVING_STATUSES,
  LoadStatus,
  RequestStatus,
  TripStatus,
} from '../database/enums.js';
import { City } from '../database/schemas/city.schema.js';
import { Load, type LoadDocument } from '../database/schemas/load.schema.js';
import { Rating } from '../database/schemas/rating.schema.js';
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
import type { CreateRequestDto } from './dto/create-request.dto.js';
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

/** What a capacity check needs, for an existing request or one about to be created. */
interface CapacityCheck {
  tripId: Types.ObjectId;
  pickupOrder: number;
  dropoffOrder: number;
  weightKg: number;
}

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
  myRating: { score: number; comment: string | null } | null;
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
    @InjectModel(Rating.name) private readonly ratings: Model<Rating>,
  ) {}

  /**
   * A shipper asks to put an open load on a trip (contract 5.6). The server
   * picks the stops from the load's cities, re-checks the matching rules and
   * capacity, and stores the price, all in one transaction.
   */
  async create(
    shipperId: string,
    dto: CreateRequestDto,
  ): Promise<RequestResponse> {
    const session = await this.requests.db.startSession();
    try {
      let response: RequestResponse | undefined;
      await session.withTransaction(async () => {
        response = await this.createInTransaction(
          session,
          toObjectId(shipperId),
          toObjectId(dto.loadId),
          toObjectId(dto.tripId),
        );
      });
      if (!response) {
        throw new InternalServerErrorException(
          'Request creation completed without a response',
        );
      }
      return response;
    } finally {
      await session.endSession();
    }
  }

  /** The shipper or the driver on the request (contract 5.6). */
  async findOne(
    actorId: string,
    actorRole: UserRole,
    id: string,
  ): Promise<RequestResponse> {
    const request = await this.requests
      .findById(toObjectId(id))
      .select('+deliveryCode')
      .exec();
    if (!request) {
      throw businessError(
        HttpStatus.NOT_FOUND,
        ErrorCode.REQUEST_NOT_FOUND,
        'Request not found',
      );
    }
    const role =
      actorRole === UserRole.DRIVER ? UserRole.DRIVER : UserRole.SHIPPER;
    this.assertAuthorized(request, toObjectId(actorId), role);
    const trip = await this.findTripOrFail(request.tripId);
    return this.serializeRequest(request, trip, role, null, actorId);
  }

  /** The shipper's own requests, newest first. */
  async findMine(
    shipperId: string,
    status?: RequestStatus,
  ): Promise<RequestResponse[]> {
    const filter: { shipperId: Types.ObjectId; status?: RequestStatus } = {
      shipperId: toObjectId(shipperId),
    };
    if (status !== undefined) {
      filter.status = status;
    }
    const requests = await this.requests
      .find(filter)
      .select('+deliveryCode')
      .sort({ createdAt: -1 })
      .exec();
    return this.serializeMany(requests, UserRole.SHIPPER, shipperId);
  }

  /** Requests on the driver's trips, newest first. */
  async findIncoming(
    driverId: string,
    status?: RequestStatus,
    tripId?: string,
  ): Promise<RequestResponse[]> {
    const filter: {
      driverId: Types.ObjectId;
      status?: RequestStatus;
      tripId?: Types.ObjectId;
    } = { driverId: toObjectId(driverId) };
    if (status !== undefined) {
      filter.status = status;
    }
    if (tripId !== undefined) {
      filter.tripId = toObjectId(tripId);
    }
    const requests = await this.requests
      .find(filter)
      .sort({ createdAt: -1 })
      .exec();
    return this.serializeMany(requests, UserRole.DRIVER, driverId);
  }

  /** Admin view of one request (contract 3.4): both phones, code always null. */
  async adminFindOne(id: string): Promise<RequestResponse> {
    const request = await this.requests.findById(toObjectId(id)).exec();
    if (!request) {
      throw businessError(
        HttpStatus.NOT_FOUND,
        ErrorCode.REQUEST_NOT_FOUND,
        'Request not found',
      );
    }
    const trip = await this.findTripOrFail(request.tripId);
    return this.serializeRequest(request, trip, UserRole.ADMIN, null);
  }

  /**
   * Serializes already-fetched request documents with admin visibility so the
   * admin module can paginate/filters at the model level and reuse the exact
   * same privacy rules as everyone else.
   */
  async adminSerialize(
    requests: TransportRequestDocument[],
  ): Promise<RequestResponse[]> {
    return this.serializeMany(requests, UserRole.ADMIN);
  }

  update(
    driverId: string,
    id: string,
    status: UpdateRequestDto['status'],
  ): Promise<RequestResponse> {
    return this.transition(driverId, id, UserRole.DRIVER, status);
  }

  /**
   * Cancel a request (contract 5.6 and 5.11). Shipper: `pending`, or
   * `accepted` while the trip is still scheduled. Driver on the trip:
   * `accepted` while scheduled. Admin: `pending` or `accepted` on any trip.
   * Exported through RequestsModule so the admin module reuses it.
   */
  async cancelRequest(
    actor: { role: 'shipper' | 'driver' | 'admin'; userId: string },
    id: string,
    session?: ClientSession,
  ): Promise<RequestResponse> {
    const requestId = toObjectId(id);
    // An outer session means the caller owns the transaction (admin module).
    if (session) {
      return this.cancelRequestInTransaction(session, actor, requestId);
    }
    const ownSession = await this.requests.db.startSession();
    try {
      let response: RequestResponse | undefined;
      await ownSession.withTransaction(async () => {
        response = await this.cancelRequestInTransaction(
          ownSession,
          actor,
          requestId,
        );
      });
      if (!response) {
        throw new InternalServerErrorException(
          'Request cancellation completed without a response',
        );
      }
      return response;
    } finally {
      await ownSession.endSession();
    }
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
      await this.lockTripForAccept(request.tripId, session);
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

  private async cancelRequestInTransaction(
    session: ClientSession,
    actor: { role: 'shipper' | 'driver' | 'admin'; userId: string },
    requestId: Types.ObjectId,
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

    const actorId = new Types.ObjectId(actor.userId);
    if (actor.role === UserRole.DRIVER) {
      if (!request.driverId.equals(actorId)) {
        throw businessError(
          HttpStatus.FORBIDDEN,
          ErrorCode.FORBIDDEN,
          'You are not the driver assigned to this request',
        );
      }
    } else if (actor.role === UserRole.SHIPPER) {
      if (!request.shipperId.equals(actorId)) {
        throw businessError(
          HttpStatus.FORBIDDEN,
          ErrorCode.LOAD_NOT_YOURS,
          'Request does not belong to you',
        );
      }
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

    let expectedStatus: RequestStatus;
    if (request.status === RequestStatus.PENDING) {
      if (actor.role === UserRole.DRIVER) {
        throw businessError(
          HttpStatus.CONFLICT,
          ErrorCode.INVALID_STATUS_TRANSITION,
          'Drivers can only cancel accepted requests',
        );
      }
      expectedStatus = RequestStatus.PENDING;
    } else if (request.status === RequestStatus.ACCEPTED) {
      if (actor.role !== UserRole.ADMIN) {
        // The lock only matches a scheduled trip whose departure is ahead,
        // so a shipper or driver can't cancel once the trip has left.
        await this.lockTripForAccept(request.tripId, session);
      }
      expectedStatus = RequestStatus.ACCEPTED;
    } else {
      throw businessError(
        HttpStatus.CONFLICT,
        ErrorCode.INVALID_STATUS_TRANSITION,
        `A ${request.status} request cannot be cancelled`,
      );
    }

    const updatedRequest = await this.requests
      .findOneAndUpdate(
        { _id: request._id, status: expectedStatus },
        {
          $set: {
            status: RequestStatus.CANCELLED,
            cancelledBy: actor.role,
            cancelledAt: new Date(),
            deliveryCode: null,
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
        `Request is no longer ${expectedStatus}`,
      );
    }

    const loadResult = await this.loads
      .updateOne(
        { _id: load._id, activeRequestId: request._id },
        {
          $set: { status: LoadStatus.OPEN, activeRequestId: null },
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
    // A cancelled request hides phones and the delivery code for everyone,
    // so serializing it as the shipper view is correct for all actors.
    return this.serializeRequest(
      updatedRequest,
      trip,
      UserRole.SHIPPER,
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

  private async createInTransaction(
    session: ClientSession,
    shipperId: Types.ObjectId,
    loadId: Types.ObjectId,
    tripId: Types.ObjectId,
  ): Promise<RequestResponse> {
    const load = await this.loads.findById(loadId).session(session).exec();
    if (!load) {
      throw businessError(
        HttpStatus.NOT_FOUND,
        ErrorCode.LOAD_NOT_FOUND,
        'Load not found',
      );
    }
    if (!load.ownerId.equals(shipperId)) {
      throw businessError(
        HttpStatus.FORBIDDEN,
        ErrorCode.LOAD_NOT_YOURS,
        'Load does not belong to you',
      );
    }
    if (load.status !== LoadStatus.OPEN) {
      throw businessError(
        HttpStatus.CONFLICT,
        ErrorCode.LOAD_NOT_OPEN,
        'Load is not open',
      );
    }
    const activeRequests = await this.requests
      .countDocuments({
        loadId: load._id,
        status: { $in: ACTIVE_REQUEST_STATUSES },
      })
      .session(session)
      .exec();
    if (load.activeRequestId || activeRequests > 0) {
      throw hasActiveRequest();
    }

    const trip = await this.trips.findById(tripId).session(session).exec();
    if (!trip) {
      throw businessError(
        HttpStatus.NOT_FOUND,
        ErrorCode.TRIP_NOT_FOUND,
        'Trip not found',
      );
    }
    const candidates = routeCandidates(trip, load);
    if (
      trip.status !== TripStatus.SCHEDULED ||
      trip.driverId.equals(shipperId) ||
      candidates.length === 0
    ) {
      throw businessError(
        HttpStatus.CONFLICT,
        ErrorCode.TRIP_NOT_MATCHING,
        'This trip does not pass through the load cities in order after the load is ready',
      );
    }

    // Same lock and capacity rules as accepting a request.
    await this.lockTripForCapacityCheck(trip._id, session);
    const reservations = await this.requests
      .find({
        tripId: trip._id,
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
    const pair = candidates.find(
      (candidate) =>
        remainingCapacityBetween(
          segments,
          candidate.pickup.order,
          candidate.dropoff.order,
        ) >= load.weightKg,
    );
    if (!pair) {
      // Throws CAPACITY_EXCEEDED with the remaining kg in the message.
      await this.assertCapacityAvailable(
        {
          tripId: trip._id,
          pickupOrder: candidates[0]!.pickup.order,
          dropoffOrder: candidates[0]!.dropoff.order,
          weightKg: load.weightKg,
        },
        trip,
        session,
      );
      throw new InternalServerErrorException('Capacity check did not fail');
    }

    const [created] = await this.requests.create(
      [
        {
          loadId: load._id,
          tripId: trip._id,
          shipperId,
          driverId: trip.driverId,
          pickupStopId: pair.pickup._id,
          dropoffStopId: pair.dropoff._id,
          pickupOrder: pair.pickup.order,
          dropoffOrder: pair.dropoff.order,
          productType: load.productType,
          weightKg: load.weightKg,
          pricePerKg: trip.pricePerKg,
          totalPrice: trip.pricePerKg * load.weightKg,
          status: RequestStatus.PENDING,
        },
      ],
      { session },
    );
    if (!created) {
      throw new InternalServerErrorException('Request was not created');
    }

    // The load stays open while pending; activeRequestId blocks a second request.
    const loadResult = await this.loads
      .updateOne(
        { _id: load._id, status: LoadStatus.OPEN, activeRequestId: null },
        { $set: { activeRequestId: created._id } },
        { session },
      )
      .exec();
    if (loadResult.modifiedCount !== 1) {
      throw hasActiveRequest();
    }

    return this.serializeRequest(
      created,
      trip,
      UserRole.SHIPPER,
      session,
      shipperId.toString(),
    );
  }

  private async findTripOrFail(tripId: Types.ObjectId): Promise<TripDocument> {
    const trip = await this.trips.findById(tripId).exec();
    if (!trip) {
      throw businessError(
        HttpStatus.NOT_FOUND,
        ErrorCode.TRIP_NOT_FOUND,
        'Trip not found',
      );
    }
    return trip;
  }

  private async serializeMany(
    requests: TransportRequestDocument[],
    actorRole: UserRole,
    viewerId?: string,
  ): Promise<RequestResponse[]> {
    if (requests.length === 0) {
      return [];
    }
    const trips = await this.trips
      .find({ _id: { $in: requests.map((request) => request.tripId) } })
      .exec();
    const tripById = new Map(trips.map((trip) => [trip._id.toString(), trip]));
    return Promise.all(
      requests.map((request) => {
        const trip = tripById.get(request.tripId.toString());
        if (!trip) {
          throw new InternalServerErrorException(
            `Request ${request._id.toString()} references a missing trip`,
          );
        }
        return this.serializeRequest(request, trip, actorRole, null, viewerId);
      }),
    );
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

  /**
   * Same lock as lockTripForCapacityCheck, but only while the trip can still
   * take requests: `scheduled` and not past its departure time. Checking in
   * the lock's filter (not on the trip read earlier) means a driver who
   * starts the trip and accepts at the same moment can't slip through.
   * Rejecting is still allowed; only accepting needs the trip ahead.
   */
  private async lockTripForAccept(
    tripId: Types.ObjectId,
    session: ClientSession,
  ): Promise<void> {
    const result = await this.trips.collection.updateOne(
      {
        _id: tripId,
        status: TripStatus.SCHEDULED,
        departureTime: { $gt: new Date() },
      },
      { $inc: { __v: 1 } },
      { session },
    );
    if (result.matchedCount !== 1) {
      throw businessError(
        HttpStatus.CONFLICT,
        ErrorCode.INVALID_STATUS_TRANSITION,
        'The trip has already left or is no longer scheduled, so this request can only be rejected',
      );
    }
  }

  private async assertCapacityAvailable(
    request: CapacityCheck,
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
    actorRole: UserRole,
    session: ClientSession | null,
    viewerId?: string,
  ): Promise<RequestResponse> {
    const [users, cities, rating] = await Promise.all([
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
      viewerId
        ? this.ratings
            .findOne({
              requestId: request._id,
              fromUserId: toObjectId(viewerId),
            })
            .select('score comment')
            .session(session)
            .exec()
        : Promise.resolve(null),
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
    // Contract 3.4: phones unlock on accepted/delivered for the two parties;
    // admin sees both phones in every state but never the delivery code.
    const isAdmin = actorRole === UserRole.ADMIN;
    const showPhone =
      isAdmin ||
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
          isAdmin || (actorRole === UserRole.SHIPPER && showPhone)
            ? (driver.phone ?? null)
            : null,
        ratingAvg: driver.ratingAvg,
        ratingCount: driver.ratingCount,
      },
      shipper: {
        id: shipper._id.toString(),
        name: shipper.name,
        phone:
          isAdmin || (actorRole === UserRole.DRIVER && showPhone)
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
      myRating: rating
        ? { score: rating.score, comment: rating.comment ?? null }
        : null,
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

function hasActiveRequest() {
  return businessError(
    HttpStatus.CONFLICT,
    ErrorCode.LOAD_HAS_ACTIVE_REQUEST,
    'Load already has a pending or accepted request',
  );
}

/**
 * Stop pairs on `trip` that can carry `load` (contract 3.2, rules 2 and 3):
 * the pickup city comes before the dropoff city, and the truck reaches the
 * pickup after the load is ready. Earliest pickup first.
 */
function routeCandidates(
  trip: TripDocument,
  load: LoadDocument,
): { pickup: Stop; dropoff: Stop }[] {
  const stops = [...trip.stops].sort((a, b) => a.order - b.order);
  const pickups = stops.filter(
    (stop) =>
      stop.cityId.equals(load.pickupCityId) &&
      stop.expectedTime >= load.readyTime,
  );
  const dropoffs = stops.filter((stop) =>
    stop.cityId.equals(load.dropoffCityId),
  );
  return pickups
    .flatMap((pickup) =>
      dropoffs
        .filter((dropoff) => dropoff.order > pickup.order)
        .map((dropoff) => ({ pickup, dropoff })),
    )
    .sort(
      (a, b) =>
        a.pickup.expectedTime.getTime() - b.pickup.expectedTime.getTime(),
    );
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

import { getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import { Types } from 'mongoose';
import { vi } from 'vitest';
import { RequestStatus, TripStatus, TruckType } from '../database/enums.js';
import { City } from '../database/schemas/city.schema.js';
import { Load } from '../database/schemas/load.schema.js';
import { TransportRequest } from '../database/schemas/request.schema.js';
import { Trip } from '../database/schemas/trip.schema.js';
import { Truck } from '../database/schemas/truck.schema.js';
import { User } from '../users/schemas/user.schema.js';
import { TripsService } from './trips.service.js';

function query<T>(value: T) {
  const result = {
    exec: vi.fn().mockResolvedValue(value),
    select: vi.fn(),
    sort: vi.fn(),
    session: vi.fn(),
  };
  result.select.mockReturnValue(result);
  result.sort.mockReturnValue(result);
  result.session.mockReturnValue(result);
  return result;
}

const hour = 3_600_000;
const future = (hours: number) =>
  new Date(Date.now() + hours * hour).toISOString();

async function setup() {
  const driverId = new Types.ObjectId();
  const latakia = { _id: new Types.ObjectId(), name: 'اللاذقية' };
  const tartus = { _id: new Types.ObjectId(), name: 'طرطوس' };
  const homs = { _id: new Types.ObjectId(), name: 'حمص' };
  const truck = {
    _id: new Types.ObjectId(),
    driverId,
    type: TruckType.COVERED,
    capacityKg: 1500,
    plateNumber: 'اللاذقية 123456',
  };

  const tripsModel = {
    findById: vi.fn(),
    find: vi.fn(),
    findOneAndUpdate: vi.fn(),
    create: vi.fn().mockImplementation(async (values: Record<string, any>) => ({
      ...values,
      _id: new Types.ObjectId(),
      stops: values.stops.map((stop: object) => ({
        ...stop,
        _id: new Types.ObjectId(),
      })),
      get: () => new Date(),
    })),
    db: { startSession: vi.fn() },
    collection: {
      updateOne: vi.fn().mockResolvedValue({ matchedCount: 1 }),
    },
  };
  const trucksModel = {
    findById: vi.fn().mockReturnValue(query(truck)),
    find: vi.fn().mockReturnValue(query([truck])),
  };
  const citiesModel = {
    countDocuments: vi.fn().mockReturnValue(query(3)),
    find: vi.fn().mockReturnValue(query([latakia, tartus, homs])),
  };
  const usersModel = {
    find: vi
      .fn()
      .mockReturnValue(
        query([
          { _id: driverId, name: 'أبو خالد', ratingAvg: 4.5, ratingCount: 2 },
        ]),
      ),
  };
  const state = {
    /** Requests still pending or accepted, seen by closeTripInTransaction. */
    openRequests: [] as { _id: Types.ObjectId; status: RequestStatus }[],
    /** Requests reserving capacity, seen by serializeTrips. */
    capacityReservations: [] as Record<string, unknown>[],
  };
  const requestsModel = {
    find: vi.fn().mockImplementation((filter?: { status?: { $in?: unknown[] } }) => {
      const statuses = (filter?.status?.$in ?? []) as unknown[];
      // closeTripInTransaction scans [pending, accepted]; serializeTrips scans
      // the capacity-reserving statuses, which are the only ones with delivered.
      return query(
        statuses.includes(RequestStatus.DELIVERED)
          ? state.capacityReservations
          : state.openRequests,
      );
    }),
    countDocuments: vi.fn(),
    updateMany: vi.fn().mockReturnValue(query({})),
  };
  const loadsModel = { updateMany: vi.fn().mockReturnValue(query({})) };

  const module = await Test.createTestingModule({
    providers: [
      TripsService,
      { provide: getModelToken(Trip.name), useValue: tripsModel },
      { provide: getModelToken(Truck.name), useValue: trucksModel },
      { provide: getModelToken(City.name), useValue: citiesModel },
      { provide: getModelToken(User.name), useValue: usersModel },
      {
        provide: getModelToken(TransportRequest.name),
        useValue: requestsModel,
      },
      { provide: getModelToken(Load.name), useValue: loadsModel },
    ],
  }).compile();

  const validDto = {
    truckId: truck._id.toString(),
    pricePerKg: 150,
    stops: [
      { cityId: latakia._id.toString(), expectedTime: future(2) },
      { cityId: tartus._id.toString(), expectedTime: future(3) },
      { cityId: homs._id.toString(), expectedTime: future(5) },
    ],
  };

  return {
    service: module.get(TripsService),
    driverId: driverId.toString(),
    cities: { latakia, tartus, homs },
    truck,
    tripsModel,
    trucksModel,
    requestsModel,
    loadsModel,
    state,
    validDto,
  };
}

describe('TripsService.create', () => {
  it('creates a scheduled trip with ordered stops and the truck capacity', async () => {
    const { service, driverId, validDto, tripsModel } = await setup();

    const trip = await service.create(driverId, validDto);

    const saved = tripsModel.create.mock.calls[0]![0];
    expect(saved).toMatchObject({
      capacityKg: 1500,
      pricePerKg: 150,
      status: TripStatus.SCHEDULED,
    });
    expect(saved.stops.map((stop: { order: number }) => stop.order)).toEqual([
      0, 1, 2,
    ]);
    expect(trip.stops.map((stop) => stop.cityName)).toEqual([
      'اللاذقية',
      'طرطوس',
      'حمص',
    ]);
    expect(trip.segments).toEqual([
      expect.objectContaining({
        fromCityName: 'اللاذقية',
        toCityName: 'طرطوس',
        remainingKg: 1500,
      }),
      expect.objectContaining({
        fromCityName: 'طرطوس',
        toCityName: 'حمص',
        remainingKg: 1500,
      }),
    ]);
    expect(trip.driver).toEqual(
      expect.objectContaining({ name: 'أبو خالد', phone: null }),
    );
  });

  it("refuses another driver's truck", async () => {
    const { service, validDto } = await setup();

    await expect(
      service.create(new Types.ObjectId().toString(), validDto),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'TRUCK_NOT_YOURS' }),
    });
  });

  it('refuses a return trip that does not start where the original ends', async () => {
    const { service, driverId, validDto, tripsModel, cities } = await setup();
    tripsModel.findById.mockReturnValue(
      query({
        driverId: new Types.ObjectId(driverId),
        status: TripStatus.SCHEDULED,
        destinationCityId: cities.homs._id, // the new trip starts in Latakia
        stops: [{ order: 0, expectedTime: new Date() }],
      }),
    );

    await expect(
      service.create(driverId, {
        ...validDto,
        returnOfTripId: new Types.ObjectId().toString(),
      }),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'INVALID_RETURN_TRIP' }),
    });
  });
});

describe('TripsService.updateStatus', () => {
  function existingTrip(driverId: string, status: TripStatus) {
    return {
      _id: new Types.ObjectId(),
      driverId: new Types.ObjectId(driverId),
      status,
    };
  }

  it('refuses moves the contract does not allow', async () => {
    const { service, driverId, tripsModel } = await setup();
    tripsModel.findById.mockReturnValue(
      query(existingTrip(driverId, TripStatus.COMPLETED)),
    );

    await expect(
      service.updateStatus(
        driverId,
        new Types.ObjectId().toString(),
        TripStatus.IN_PROGRESS,
      ),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'INVALID_STATUS_TRANSITION' }),
    });
  });

  it('refuses to cancel a trip with an accepted request', async () => {
    const { service, driverId, tripsModel, requestsModel, state } =
      await setup();
    tripsModel.findById.mockReturnValue(
      query(existingTrip(driverId, TripStatus.SCHEDULED)),
    );
    tripsModel.db.startSession.mockResolvedValue({
      withTransaction: (work: () => Promise<unknown>) => work(),
      endSession: vi.fn(),
    });
    state.openRequests = [
      { _id: new Types.ObjectId(), status: RequestStatus.ACCEPTED },
    ];

    await expect(
      service.updateStatus(
        driverId,
        new Types.ObjectId().toString(),
        TripStatus.CANCELLED,
      ),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'TRIP_HAS_ACCEPTED_REQUESTS' }),
    });
    expect(requestsModel.updateMany).not.toHaveBeenCalled();
  });

  it("refuses to change another driver's trip", async () => {
    const { service, tripsModel } = await setup();
    tripsModel.findById.mockReturnValue(
      query(
        existingTrip(new Types.ObjectId().toString(), TripStatus.SCHEDULED),
      ),
    );

    await expect(
      service.updateStatus(
        new Types.ObjectId().toString(),
        new Types.ObjectId().toString(),
        TripStatus.IN_PROGRESS,
      ),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'FORBIDDEN' }),
    });
  });
});

describe('TripsService.closeTrip', () => {
  /** A trip doc complete enough for findTrip + serializeTrips. */
  function fullTrip(
    driverId: string,
    status: TripStatus,
    cities: { latakia: { _id: Types.ObjectId }; tartus: { _id: Types.ObjectId } },
  ) {
    const now = new Date();
    return {
      _id: new Types.ObjectId(),
      driverId: new Types.ObjectId(driverId),
      truckId: new Types.ObjectId(),
      capacityKg: 1500,
      pricePerKg: 10,
      status,
      stops: [
        {
          _id: new Types.ObjectId(),
          order: 0,
          cityId: cities.latakia._id,
          expectedTime: new Date(now.getTime() - hour),
        },
        {
          _id: new Types.ObjectId(),
          order: 1,
          cityId: cities.tartus._id,
          expectedTime: now,
        },
      ],
      originCityId: cities.latakia._id,
      destinationCityId: cities.tartus._id,
      departureTime: new Date(now.getTime() - hour),
      returnOfTripId: null,
      get: () => now,
    };
  }

  function mockSession(tripsModel: {
    db: { startSession: ReturnType<typeof vi.fn> };
  }) {
    tripsModel.db.startSession.mockResolvedValue({
      withTransaction: (work: () => Promise<unknown>) => work(),
      endSession: vi.fn(),
    });
  }

  function mockClose(
    tripsModel: {
      findById: ReturnType<typeof vi.fn>;
      findOneAndUpdate: ReturnType<typeof vi.fn>;
    },
    trip: Record<string, unknown>,
    target: TripStatus,
  ) {
    tripsModel.findById.mockReturnValue(query(trip));
    tripsModel.findOneAndUpdate.mockReturnValue(
      query({ ...trip, status: target }),
    );
  }

  it('blocks the driver completing a trip that still has an accepted request', async () => {
    const { service, driverId, tripsModel, state, cities } = await setup();
    const trip = fullTrip(driverId, TripStatus.IN_PROGRESS, cities);
    mockClose(tripsModel, trip, TripStatus.COMPLETED);
    mockSession(tripsModel);
    state.openRequests = [
      { _id: new Types.ObjectId(), status: RequestStatus.ACCEPTED },
    ];

    await expect(
      service.updateStatus(driverId, trip._id.toString(), TripStatus.COMPLETED),
    ).rejects.toMatchObject({
      status: 409,
      response: expect.objectContaining({
        code: 'TRIP_HAS_UNDELIVERED_REQUESTS',
      }),
    });
  });

  it('lets the driver complete once every request is delivered', async () => {
    const { service, driverId, tripsModel, state, cities } = await setup();
    const trip = fullTrip(driverId, TripStatus.IN_PROGRESS, cities);
    mockClose(tripsModel, trip, TripStatus.COMPLETED);
    mockSession(tripsModel);
    // Delivered requests are neither pending nor accepted: nothing to unwind.
    state.openRequests = [];

    const response = await service.updateStatus(
      driverId,
      trip._id.toString(),
      TripStatus.COMPLETED,
    );

    expect(response.status).toBe(TripStatus.COMPLETED);
    expect(tripsModel.collection.updateOne).toHaveBeenCalledWith(
      { _id: trip._id },
      { $inc: { __v: 1 } },
      expect.objectContaining({ session: expect.anything() }),
    );
  });

  it('rejects pending requests and reopens their loads when a driver cancels', async () => {
    const { service, driverId, tripsModel, requestsModel, loadsModel, state, cities } =
      await setup();
    const trip = fullTrip(driverId, TripStatus.SCHEDULED, cities);
    mockClose(tripsModel, trip, TripStatus.CANCELLED);
    mockSession(tripsModel);
    const pendingId = new Types.ObjectId();
    state.openRequests = [{ _id: pendingId, status: RequestStatus.PENDING }];

    const response = await service.updateStatus(
      driverId,
      trip._id.toString(),
      TripStatus.CANCELLED,
    );

    expect(response.status).toBe(TripStatus.CANCELLED);
    expect(requestsModel.updateMany).toHaveBeenCalledWith(
      { _id: { $in: [pendingId] }, status: RequestStatus.PENDING },
      { $set: { status: RequestStatus.REJECTED } },
      expect.any(Object),
    );
    expect(loadsModel.updateMany).toHaveBeenCalledWith(
      { activeRequestId: { $in: [pendingId] } },
      { $set: { status: 'open', activeRequestId: null } },
      expect.any(Object),
    );
  });

  it('lets an admin cancel an in-progress trip, cancelling accepted requests', async () => {
    const { service, driverId, tripsModel, requestsModel, loadsModel, state, cities } =
      await setup();
    const trip = fullTrip(driverId, TripStatus.IN_PROGRESS, cities);
    mockClose(tripsModel, trip, TripStatus.CANCELLED);
    mockSession(tripsModel);
    const acceptedId = new Types.ObjectId();
    const pendingId = new Types.ObjectId();
    state.openRequests = [
      { _id: acceptedId, status: RequestStatus.ACCEPTED },
      { _id: pendingId, status: RequestStatus.PENDING },
    ];

    const response = await service.closeTrip(
      trip._id.toString(),
      TripStatus.CANCELLED,
      { actor: 'admin' },
    );

    expect(response.status).toBe(TripStatus.CANCELLED);
    expect(requestsModel.updateMany).toHaveBeenCalledWith(
      { _id: { $in: [acceptedId] }, status: RequestStatus.ACCEPTED },
      {
        $set: expect.objectContaining({
          status: RequestStatus.CANCELLED,
          cancelledBy: 'admin',
          deliveryCode: null,
        }),
      },
      expect.any(Object),
    );
    expect(loadsModel.updateMany).toHaveBeenCalledWith(
      { activeRequestId: { $in: [acceptedId] } },
      { $set: { status: 'open', activeRequestId: null } },
      expect.any(Object),
    );
    expect(requestsModel.updateMany).toHaveBeenCalledWith(
      { _id: { $in: [pendingId] }, status: RequestStatus.PENDING },
      { $set: { status: RequestStatus.REJECTED } },
      expect.any(Object),
    );
  });

  it('blocks an admin completing with accepted requests unless forced', async () => {
    const { service, driverId, tripsModel, requestsModel, state, cities } =
      await setup();
    const trip = fullTrip(driverId, TripStatus.IN_PROGRESS, cities);
    mockClose(tripsModel, trip, TripStatus.COMPLETED);
    mockSession(tripsModel);
    state.openRequests = [
      { _id: new Types.ObjectId(), status: RequestStatus.ACCEPTED },
    ];

    await expect(
      service.closeTrip(trip._id.toString(), TripStatus.COMPLETED, {
        actor: 'admin',
      }),
    ).rejects.toMatchObject({
      status: 409,
      response: expect.objectContaining({
        code: 'TRIP_HAS_UNDELIVERED_REQUESTS',
      }),
    });
    expect(requestsModel.updateMany).not.toHaveBeenCalled();
  });

  it('lets an admin force-complete, cancelling the undelivered requests', async () => {
    const { service, driverId, tripsModel, requestsModel, loadsModel, state, cities } =
      await setup();
    const trip = fullTrip(driverId, TripStatus.SCHEDULED, cities);
    mockClose(tripsModel, trip, TripStatus.COMPLETED);
    mockSession(tripsModel);
    const acceptedId = new Types.ObjectId();
    state.openRequests = [
      { _id: acceptedId, status: RequestStatus.ACCEPTED },
    ];

    const response = await service.closeTrip(
      trip._id.toString(),
      TripStatus.COMPLETED,
      { actor: 'admin', forceCancelUndelivered: true },
    );

    expect(response.status).toBe(TripStatus.COMPLETED);
    expect(requestsModel.updateMany).toHaveBeenCalledWith(
      { _id: { $in: [acceptedId] }, status: RequestStatus.ACCEPTED },
      expect.objectContaining({
        $set: expect.objectContaining({ status: RequestStatus.CANCELLED }),
      }),
      expect.any(Object),
    );
    expect(loadsModel.updateMany).toHaveBeenCalledWith(
      { activeRequestId: { $in: [acceptedId] } },
      { $set: { status: 'open', activeRequestId: null } },
      expect.any(Object),
    );
  });

  it('refuses admin closes from completed or cancelled trips', async () => {
    const { service, driverId, tripsModel, cities } = await setup();
    const trip = fullTrip(driverId, TripStatus.COMPLETED, cities);
    mockClose(tripsModel, trip, TripStatus.CANCELLED);
    mockSession(tripsModel);

    await expect(
      service.closeTrip(trip._id.toString(), TripStatus.CANCELLED, {
        actor: 'admin',
      }),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'INVALID_STATUS_TRANSITION' }),
    });
  });

  it('refuses a driver closing a trip they do not own', async () => {
    const { service, tripsModel, cities } = await setup();
    const trip = fullTrip(
      new Types.ObjectId().toString(),
      TripStatus.IN_PROGRESS,
      cities,
    );
    mockClose(tripsModel, trip, TripStatus.COMPLETED);

    await expect(
      service.closeTrip(trip._id.toString(), TripStatus.COMPLETED, {
        actor: 'driver',
        driverId: new Types.ObjectId().toString(),
      }),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'FORBIDDEN' }),
    });
  });
});

import { getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import { Types } from 'mongoose';
import { vi } from 'vitest';
import { LoadStatus, RequestStatus, TripStatus } from '../database/enums.js';
import { City } from '../database/schemas/city.schema.js';
import { Load } from '../database/schemas/load.schema.js';
import { Rating } from '../database/schemas/rating.schema.js';
import { TransportRequest } from '../database/schemas/request.schema.js';
import { Trip } from '../database/schemas/trip.schema.js';
import { User, UserRole } from '../users/schemas/user.schema.js';
import { RequestsService } from './requests.service.js';

function query<T>(value: T) {
  const result = {
    exec: vi.fn().mockResolvedValue(value),
    select: vi.fn(),
    session: vi.fn(),
    sort: vi.fn(),
  };
  result.select.mockReturnValue(result);
  result.session.mockReturnValue(result);
  result.sort.mockReturnValue(result);
  return result;
}

const now = new Date('2026-12-01T06:00:00.000Z');
const at = (hours: number) => new Date(now.getTime() + hours * 3_600_000);

function setup(
  options: {
    reservedKg?: number;
    readyTime?: Date;
    activeRequestId?: Types.ObjectId | null;
  } = {},
) {
  const shipperId = new Types.ObjectId();
  const driverId = new Types.ObjectId();
  const tartus = { _id: new Types.ObjectId(), name: 'طرطوس' };
  const homs = { _id: new Types.ObjectId(), name: 'حمص' };

  const trip = {
    _id: new Types.ObjectId(),
    driverId,
    status: TripStatus.SCHEDULED,
    capacityKg: 1000,
    pricePerKg: 150,
    stops: [
      {
        _id: new Types.ObjectId(),
        order: 0,
        cityId: tartus._id,
        expectedTime: at(1),
      },
      {
        _id: new Types.ObjectId(),
        order: 1,
        cityId: homs._id,
        expectedTime: at(3),
      },
    ],
  };
  const load = {
    _id: new Types.ObjectId(),
    ownerId: shipperId,
    status: LoadStatus.OPEN,
    activeRequestId: options.activeRequestId ?? null,
    pickupCityId: tartus._id,
    dropoffCityId: homs._id,
    readyTime: options.readyTime ?? now,
    weightKg: 700,
    productType: 'tomatoes',
  };
  const reservations =
    options.reservedKg === undefined
      ? []
      : [
          {
            tripId: trip._id,
            pickupOrder: 0,
            dropoffOrder: 1,
            weightKg: options.reservedKg,
            status: RequestStatus.ACCEPTED,
          },
        ];

  const session = {
    withTransaction: vi.fn(async (work: () => Promise<void>) => work()),
    endSession: vi.fn().mockResolvedValue(undefined),
  };
  const requestModel = {
    db: { startSession: vi.fn().mockResolvedValue(session) },
    countDocuments: vi.fn().mockReturnValue(query(0)),
    find: vi.fn().mockReturnValue(query(reservations)),
    findById: vi.fn(),
    create: vi
      .fn()
      .mockImplementation(async ([doc]: [Record<string, unknown>]) => [
        {
          ...doc,
          _id: new Types.ObjectId(),
          deliveryCode: null,
          acceptedAt: null,
          deliveredAt: null,
          get: () => now,
        },
      ]),
  };
  const loadModel = {
    findById: vi.fn().mockReturnValue(query(load)),
    updateOne: vi.fn().mockReturnValue(query({ modifiedCount: 1 })),
  };
  const tripModel = {
    findById: vi.fn().mockReturnValue(query(trip)),
    find: vi.fn().mockReturnValue(query([trip])),
    collection: { updateOne: vi.fn().mockResolvedValue({ matchedCount: 1 }) },
  };
  const users = [
    {
      _id: driverId,
      name: 'أبو خالد',
      phone: '+963900000001',
      ratingAvg: 4.5,
      ratingCount: 2,
    },
    {
      _id: shipperId,
      name: 'أم أحمد',
      phone: '+963900000003',
      ratingAvg: null,
      ratingCount: 0,
    },
  ];

  return {
    shipperId: shipperId.toString(),
    driverId: driverId.toString(),
    trip,
    load,
    requestModel,
    loadModel,
    createService: async () => {
      const module = await Test.createTestingModule({
        providers: [
          RequestsService,
          {
            provide: getModelToken(TransportRequest.name),
            useValue: requestModel,
          },
          { provide: getModelToken(Load.name), useValue: loadModel },
          { provide: getModelToken(Trip.name), useValue: tripModel },
          {
            provide: getModelToken(User.name),
            useValue: { find: vi.fn().mockReturnValue(query(users)) },
          },
          {
            provide: getModelToken(City.name),
            useValue: { find: vi.fn().mockReturnValue(query([tartus, homs])) },
          },
          {
            provide: getModelToken(Rating.name),
            useValue: { findOne: vi.fn().mockReturnValue(query(null)) },
          },
        ],
      }).compile();
      return module.get(RequestsService);
    },
  };
}

describe('RequestsService.create', () => {
  it('creates a pending request with the stops and price worked out by the server', async () => {
    const state = setup();
    const service = await state.createService();

    const response = await service.create(state.shipperId, {
      loadId: state.load._id.toString(),
      tripId: state.trip._id.toString(),
    });

    expect(response).toMatchObject({
      status: RequestStatus.PENDING,
      weightKg: 700,
      pricePerKg: 150,
      totalPrice: 105_000,
      deliveryCode: null,
      pickupStop: expect.objectContaining({ cityName: 'طرطوس', order: 0 }),
      dropoffStop: expect.objectContaining({ cityName: 'حمص', order: 1 }),
    });
    // privacy: the driver's phone stays hidden until the driver accepts
    expect(response.driver).toMatchObject({ name: 'أبو خالد', phone: null });
    expect(state.loadModel.updateOne).toHaveBeenCalledWith(
      expect.objectContaining({ activeRequestId: null }),
      { $set: { activeRequestId: expect.any(Types.ObjectId) } },
      expect.any(Object),
    );
  });

  it('refuses when accepted requests leave too little space', async () => {
    const state = setup({ reservedKg: 500 });
    const service = await state.createService();

    await expect(
      service.create(state.shipperId, {
        loadId: state.load._id.toString(),
        tripId: state.trip._id.toString(),
      }),
    ).rejects.toMatchObject({
      response: expect.objectContaining({
        code: 'CAPACITY_EXCEEDED',
        message: 'Only 500 kg left between طرطوس and حمص',
      }),
    });
    expect(state.requestModel.create).not.toHaveBeenCalled();
  });

  it('refuses a trip that reaches the pickup city before the load is ready', async () => {
    const state = setup({ readyTime: at(2) });
    const service = await state.createService();

    await expect(
      service.create(state.shipperId, {
        loadId: state.load._id.toString(),
        tripId: state.trip._id.toString(),
      }),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'TRIP_NOT_MATCHING' }),
    });
  });

  it('refuses a second request while one is pending or accepted', async () => {
    const state = setup({ activeRequestId: new Types.ObjectId() });
    const service = await state.createService();

    await expect(
      service.create(state.shipperId, {
        loadId: state.load._id.toString(),
        tripId: state.trip._id.toString(),
      }),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'LOAD_HAS_ACTIVE_REQUEST' }),
    });
  });

  it("refuses another shipper's load", async () => {
    const state = setup();
    const service = await state.createService();

    await expect(
      service.create(new Types.ObjectId().toString(), {
        loadId: state.load._id.toString(),
        tripId: state.trip._id.toString(),
      }),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'LOAD_NOT_YOURS' }),
    });
  });
});

describe('RequestsService reads', () => {
  it('lists incoming requests for the driver only, filtered by status and trip', async () => {
    const state = setup();
    const service = await state.createService();

    await service.findIncoming(
      state.driverId,
      RequestStatus.PENDING,
      state.trip._id.toString(),
    );

    expect(state.requestModel.find).toHaveBeenCalledWith({
      driverId: new Types.ObjectId(state.driverId),
      status: RequestStatus.PENDING,
      tripId: state.trip._id,
    });
  });

  it('refuses to show a request to a shipper who is not on it', async () => {
    const state = setup();
    state.requestModel.findById.mockReturnValue(
      query({
        _id: new Types.ObjectId(),
        shipperId: new Types.ObjectId(),
        driverId: new Types.ObjectId(state.driverId),
        tripId: state.trip._id,
      }),
    );
    const service = await state.createService();

    await expect(
      service.findOne(
        new Types.ObjectId().toString(),
        UserRole.SHIPPER,
        new Types.ObjectId().toString(),
      ),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'LOAD_NOT_YOURS' }),
    });
  });
});

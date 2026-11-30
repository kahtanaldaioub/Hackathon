import { Test } from '@nestjs/testing';
import { getModelToken } from '@nestjs/mongoose';
import { Types } from 'mongoose';
import { vi } from 'vitest';
import { LoadStatus, RequestStatus, TripStatus } from '../database/enums.js';
import { City } from '../database/schemas/city.schema.js';
import { Load, type LoadDocument } from '../database/schemas/load.schema.js';
import { TransportRequest } from '../database/schemas/request.schema.js';
import { Trip, type TripDocument } from '../database/schemas/trip.schema.js';
import { Truck } from '../database/schemas/truck.schema.js';
import { User, UserRole } from '../users/schemas/user.schema.js';
import { LoadsService } from './loads.service.js';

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

describe('LoadsService matching', () => {
  it('filters by route, ready time, capacity, and owner, then sorts by price', async () => {
    const ownerId = new Types.ObjectId();
    const driverId = new Types.ObjectId();
    const otherDriverId = new Types.ObjectId();
    const pickupCityId = new Types.ObjectId();
    const dropoffCityId = new Types.ObjectId();
    const loadId = new Types.ObjectId();
    const readyTime = new Date('2026-12-01T06:00:00.000Z');
    const pickupTime = new Date('2026-12-01T07:00:00.000Z');

    const load = {
      _id: loadId,
      ownerId,
      pickupCityId,
      dropoffCityId,
      readyTime,
      weightKg: 700,
      status: LoadStatus.OPEN,
    } as LoadDocument;

    const makeTrip = (driver: Types.ObjectId, pricePerKg: number, time: Date) =>
      ({
        _id: new Types.ObjectId(),
        driverId: driver,
        truckId: new Types.ObjectId(),
        capacityKg: 1000,
        pricePerKg,
        status: TripStatus.SCHEDULED,
        returnOfTripId: null,
        originCityId: pickupCityId,
        destinationCityId: dropoffCityId,
        departureTime: time,
        get: () => time,
        stops: [
          {
            _id: new Types.ObjectId(),
            order: 0,
            cityId: pickupCityId,
            expectedTime: time,
          },
          {
            _id: new Types.ObjectId(),
            order: 1,
            cityId: dropoffCityId,
            expectedTime: new Date(time.getTime() + 3_600_000),
          },
        ],
      }) as unknown as TripDocument;

    const cheaperTrip = makeTrip(otherDriverId, 10, pickupTime);
    const dearerTrip = makeTrip(driverId, 15, pickupTime);
    const earlyTrip = makeTrip(
      otherDriverId,
      8,
      new Date(readyTime.getTime() - 1),
    );
    const ownerTrip = makeTrip(ownerId, 5, pickupTime);
    const fullTrip = makeTrip(otherDriverId, 9, pickupTime);
    const trips = [dearerTrip, earlyTrip, ownerTrip, fullTrip, cheaperTrip];

    const request = {
      tripId: fullTrip._id,
      pickupOrder: 0,
      dropoffOrder: 1,
      weightKg: 301,
      status: RequestStatus.ACCEPTED,
    };

    const cityDocs = [
      { _id: pickupCityId, name: 'Pickup' },
      { _id: dropoffCityId, name: 'Dropoff' },
    ];
    const driverDocs = [driverId, otherDriverId].map((_id) => ({
      _id,
      name: 'Driver',
      ratingAvg: null,
      ratingCount: 0,
    }));
    const truckDocs = trips.map((trip) => ({
      _id: trip.truckId,
      type: 'covered',
      capacityKg: 1000,
      plateNumber: 'plate',
    }));

    const module = await Test.createTestingModule({
      providers: [
        LoadsService,
        {
          provide: getModelToken(Load.name),
          useValue: { findById: vi.fn().mockReturnValue(query(load)) },
        },
        {
          provide: getModelToken(City.name),
          useValue: { find: vi.fn().mockReturnValue(query(cityDocs)) },
        },
        {
          provide: getModelToken(Trip.name),
          useValue: { find: vi.fn().mockReturnValue(query(trips)) },
        },
        {
          provide: getModelToken(TransportRequest.name),
          useValue: { find: vi.fn().mockReturnValue(query([request])) },
        },
        {
          provide: getModelToken(User.name),
          useValue: { find: vi.fn().mockReturnValue(query(driverDocs)) },
        },
        {
          provide: getModelToken(Truck.name),
          useValue: { find: vi.fn().mockReturnValue(query(truckDocs)) },
        },
      ],
    }).compile();

    const matches = await module
      .get(LoadsService)
      .findMatches(ownerId.toString(), loadId.toString());

    expect(matches).toHaveLength(2);
    expect(matches.map((match) => match.trip.pricePerKg)).toEqual([10, 15]);
    expect(matches[0]?.remainingCapacityKg).toBe(1000);
    expect(matches[0]?.trip.driver).toMatchObject({ phone: null });
    await module.close();
  });
});

describe('LoadsService.cancelLoad', () => {
  const ownerId = new Types.ObjectId();
  const loadId = new Types.ObjectId();

  function loadDoc(overrides: Record<string, unknown> = {}) {
    const status = (overrides.status as LoadStatus) ?? LoadStatus.OPEN;
    return {
      _id: loadId,
      ownerId,
      pickupCityId: new Types.ObjectId(),
      dropoffCityId: new Types.ObjectId(),
      status,
      activeRequestId: null,
      toJSON() {
        return {
          id: loadId.toString(),
          status,
          productType: 'tomatoes',
          weightKg: 100,
          pickupCityId: new Types.ObjectId().toString(),
          dropoffCityId: new Types.ObjectId().toString(),
        };
      },
      ...overrides,
    };
  }

  async function createService(loadsModel: {
    findById: ReturnType<typeof vi.fn>;
    updateOne: ReturnType<typeof vi.fn>;
  }) {
    const module = await Test.createTestingModule({
      providers: [
        LoadsService,
        { provide: getModelToken(Load.name), useValue: loadsModel },
        {
          provide: getModelToken(City.name),
          useValue: { find: vi.fn().mockReturnValue(query([])) },
        },
        { provide: getModelToken(Trip.name), useValue: {} },
        { provide: getModelToken(TransportRequest.name), useValue: {} },
        {
          provide: getModelToken(User.name),
          useValue: { find: vi.fn().mockReturnValue(query([])) },
        },
        { provide: getModelToken(Truck.name), useValue: {} },
      ],
    }).compile();
    return module.get(LoadsService);
  }

  it('cancels an open load with a guarded update', async () => {
    const open = loadDoc();
    const cancelled = loadDoc({ status: LoadStatus.CANCELLED });
    const loadsModel = {
      findById: vi
        .fn()
        .mockReturnValueOnce(query(open))
        .mockReturnValue(query(cancelled)),
      updateOne: vi.fn().mockReturnValue({
        exec: vi.fn().mockResolvedValue({ modifiedCount: 1 }),
      }),
    };
    const service = await createService(loadsModel);

    const result = await service.cancelLoad(loadId.toString(), {
      id: ownerId.toString(),
      role: UserRole.SHIPPER,
    });

    expect(loadsModel.updateOne).toHaveBeenCalledWith(
      {
        _id: loadId,
        status: LoadStatus.OPEN,
        activeRequestId: null,
      },
      { $set: { status: LoadStatus.CANCELLED } },
    );
    expect(result.status).toBe(LoadStatus.CANCELLED);
  });

  it('returns LOAD_NOT_FOUND for a missing load', async () => {
    const service = await createService({
      findById: vi.fn().mockReturnValue(query(null)),
      updateOne: vi.fn(),
    });

    await expect(
      service.cancelLoad(loadId.toString(), {
        id: ownerId.toString(),
        role: UserRole.SHIPPER,
      }),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'LOAD_NOT_FOUND' }),
    });
  });

  it('returns LOAD_NOT_YOURS for another shipper', async () => {
    const service = await createService({
      findById: vi.fn().mockReturnValue(query(loadDoc())),
      updateOne: vi.fn(),
    });

    await expect(
      service.cancelLoad(loadId.toString(), {
        id: new Types.ObjectId().toString(),
        role: UserRole.SHIPPER,
      }),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'LOAD_NOT_YOURS' }),
    });
  });

  it('lets an admin cancel another user\'s load', async () => {
    const cancelled = loadDoc({ status: LoadStatus.CANCELLED });
    const loadsModel = {
      findById: vi
        .fn()
        .mockReturnValueOnce(query(loadDoc()))
        .mockReturnValue(query(cancelled)),
      updateOne: vi.fn().mockReturnValue({
        exec: vi.fn().mockResolvedValue({ modifiedCount: 1 }),
      }),
    };
    const service = await createService(loadsModel);

    const result = await service.cancelLoad(loadId.toString(), {
      id: new Types.ObjectId().toString(),
      role: UserRole.ADMIN,
    });

    expect(result.status).toBe(LoadStatus.CANCELLED);
  });

  it('returns LOAD_HAS_ACTIVE_REQUEST when the load is open with an active request', async () => {
    const withRequest = loadDoc({ activeRequestId: new Types.ObjectId() });
    const service = await createService({
      findById: vi.fn().mockReturnValue(query(withRequest)),
      updateOne: vi.fn().mockReturnValue({
        exec: vi.fn().mockResolvedValue({ modifiedCount: 0 }),
      }),
    });

    await expect(
      service.cancelLoad(loadId.toString(), {
        id: ownerId.toString(),
        role: UserRole.SHIPPER,
      }),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'LOAD_HAS_ACTIVE_REQUEST' }),
    });
  });

  it.each([LoadStatus.MATCHED, LoadStatus.DELIVERED, LoadStatus.CANCELLED])(
    'returns INVALID_STATUS_TRANSITION for a %s load',
    async (status) => {
      const service = await createService({
        findById: vi.fn().mockReturnValue(query(loadDoc({ status }))),
        updateOne: vi.fn().mockReturnValue({
          exec: vi.fn().mockResolvedValue({ modifiedCount: 0 }),
        }),
      });

      await expect(
        service.cancelLoad(loadId.toString(), {
          id: ownerId.toString(),
          role: UserRole.SHIPPER,
        }),
      ).rejects.toMatchObject({
        response: expect.objectContaining({
          code: 'INVALID_STATUS_TRANSITION',
        }),
      });
    },
  );
});

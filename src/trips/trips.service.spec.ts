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
  const requestsModel = {
    find: vi.fn().mockReturnValue(query([])),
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
    const { service, driverId, tripsModel, requestsModel } = await setup();
    tripsModel.findById.mockReturnValue(
      query(existingTrip(driverId, TripStatus.SCHEDULED)),
    );
    tripsModel.db.startSession.mockResolvedValue({
      withTransaction: (work: () => Promise<unknown>) => work(),
      endSession: vi.fn(),
    });
    requestsModel.countDocuments.mockReturnValue(query(1));

    await expect(
      service.updateStatus(
        driverId,
        new Types.ObjectId().toString(),
        TripStatus.CANCELLED,
      ),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'TRIP_HAS_ACCEPTED_REQUESTS' }),
    });
    expect(requestsModel.countDocuments).toHaveBeenCalledWith(
      expect.objectContaining({ status: RequestStatus.ACCEPTED }),
    );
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

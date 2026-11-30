import { Test } from '@nestjs/testing';
import { getModelToken } from '@nestjs/mongoose';
import { Types } from 'mongoose';
import { vi } from 'vitest';
import { LoadStatus, RequestStatus, TripStatus } from '../database/enums.js';
import { City } from '../database/schemas/city.schema.js';
import { Load } from '../database/schemas/load.schema.js';
import { Rating } from '../database/schemas/rating.schema.js';
import { TransportRequest } from '../database/schemas/request.schema.js';
import { Trip } from '../database/schemas/trip.schema.js';
import { User, UserRole } from '../users/schemas/user.schema.js';
import { LoadsService } from '../loads/loads.service.js';
import { RequestsService } from '../requests/requests.service.js';
import { StatsService } from '../stats/stats.service.js';
import { TripsService } from '../trips/trips.service.js';
import { AdminService } from './admin.service.js';
import type {
  AdminLoadsQueryDto,
  AdminRatingsQueryDto,
  AdminRequestsQueryDto,
  AdminTripsQueryDto,
  AdminUsersQueryDto,
} from './dto/admin-query.dto.js';

function query<T>(value: T) {
  const result = {
    exec: vi.fn().mockResolvedValue(value),
    select: vi.fn(),
    sort: vi.fn(),
    skip: vi.fn(),
    limit: vi.fn(),
    session: vi.fn(),
  };
  result.select.mockReturnValue(result);
  result.sort.mockReturnValue(result);
  result.skip.mockReturnValue(result);
  result.limit.mockReturnValue(result);
  result.session.mockReturnValue(result);
  return result;
}

function page<T extends object>(overrides: Partial<T> = {}): T {
  return { page: 1, limit: 20, ...overrides } as T;
}

async function setup() {
  const usersModel = {
    find: vi.fn().mockReturnValue(query([])),
    findById: vi.fn().mockReturnValue(query(null)),
    countDocuments: vi.fn().mockReturnValue(query(0)),
  };
  const tripsModel = {
    find: vi.fn().mockReturnValue(query([])),
    findById: vi.fn().mockReturnValue(query(null)),
    countDocuments: vi.fn().mockReturnValue(query(0)),
  };
  const loadsModel = {
    find: vi.fn().mockReturnValue(query([])),
    findById: vi.fn().mockReturnValue(query(null)),
    countDocuments: vi.fn().mockReturnValue(query(0)),
  };
  const requestsModel = {
    find: vi.fn().mockReturnValue(query([])),
    countDocuments: vi.fn().mockReturnValue(query(0)),
  };
  const ratingsModel = {
    find: vi.fn().mockReturnValue(query([])),
    countDocuments: vi.fn().mockReturnValue(query(0)),
  };
  const citiesModel = {
    find: vi.fn().mockReturnValue(query([])),
  };
  const tripsService = {
    serializeTrips: vi.fn().mockResolvedValue([]),
  };
  const loadsService = {
    serializeLoads: vi.fn().mockResolvedValue([]),
  };
  const requestsService = {
    adminSerialize: vi.fn().mockImplementation(async (docs: unknown[]) =>
      docs.map((doc) => ({ id: (doc as { _id: Types.ObjectId })._id.toString() })),
    ),
    adminFindOne: vi.fn(),
  };
  const statsService = {
    corridor: vi.fn().mockResolvedValue({
      baselineCostPerKg: 250,
      platformAvgCostPerKg: 128,
      savingsPercent: 49,
      avgOccupancyPercent: 60,
      deliveredRequests: 7,
      deliveredKg: 1400,
      returnTripsWithLoad: 1,
    }),
  };

  const module = await Test.createTestingModule({
    providers: [
      AdminService,
      { provide: getModelToken(User.name), useValue: usersModel },
      { provide: getModelToken(Trip.name), useValue: tripsModel },
      { provide: getModelToken(Load.name), useValue: loadsModel },
      {
        provide: getModelToken(TransportRequest.name),
        useValue: requestsModel,
      },
      { provide: getModelToken(Rating.name), useValue: ratingsModel },
      { provide: getModelToken(City.name), useValue: citiesModel },
      { provide: TripsService, useValue: tripsService },
      { provide: LoadsService, useValue: loadsService },
      { provide: RequestsService, useValue: requestsService },
      { provide: StatsService, useValue: statsService },
    ],
  }).compile();

  return {
    service: module.get(AdminService),
    usersModel,
    tripsModel,
    loadsModel,
    requestsModel,
    ratingsModel,
    citiesModel,
    tripsService,
    loadsService,
    requestsService,
    statsService,
  };
}

describe('AdminService.overview', () => {
  it('returns counts by status, the stuck block and corridor stats', async () => {
    const { service, usersModel, tripsModel, loadsModel, requestsModel, statsService } =
      await setup();
    // Distinct counts per call, in call order.
    const userCounts = [4, 2, 1, 1];
    usersModel.countDocuments
      .mockReturnValueOnce(query(userCounts[0]))
      .mockReturnValueOnce(query(userCounts[1]))
      .mockReturnValueOnce(query(userCounts[2]))
      .mockReturnValueOnce(query(userCounts[3]));
    const tripCounts = [3, 1, 3, 0];
    for (const count of tripCounts) {
      tripsModel.countDocuments.mockReturnValueOnce(query(count));
    }
    const loadCounts = [5, 1, 9, 0];
    for (const count of loadCounts) {
      loadsModel.countDocuments.mockReturnValueOnce(query(count));
    }
    const requestCounts = [2, 1, 1, 7, 0];
    for (const count of requestCounts) {
      requestsModel.countDocuments.mockReturnValueOnce(query(count));
    }
    // Stuck block: acceptedOnDepartedTrips uses find() not countDocuments.
    requestsModel.find.mockReturnValue(query([]));
    tripsModel.countDocuments
      .mockReturnValueOnce(query(0)) // in_progress over 24h
      .mockReturnValueOnce(query(0)); // placeholder, see below

    const overview = await service.overview();

    expect(overview.users).toEqual({
      shipper: 4,
      driver: 2,
      admin: 1,
      disabled: 1,
    });
    expect(overview.trips).toEqual({
      [TripStatus.SCHEDULED]: 3,
      [TripStatus.IN_PROGRESS]: 1,
      [TripStatus.COMPLETED]: 3,
      [TripStatus.CANCELLED]: 0,
    });
    expect(overview.requests).toEqual({
      [RequestStatus.PENDING]: 2,
      [RequestStatus.ACCEPTED]: 1,
      [RequestStatus.REJECTED]: 1,
      [RequestStatus.DELIVERED]: 7,
      [RequestStatus.CANCELLED]: 0,
    });
    expect(overview.stuck).toEqual({
      acceptedOnDepartedTrips: 0,
      tripsInProgressOver24h: 0,
      lockedDeliveries: 0,
      openLoadsOlderThan7Days: 0,
    });
    expect(overview.stats).toEqual(
      expect.objectContaining({ baselineCostPerKg: 250 }),
    );
    expect(statsService.corridor).toHaveBeenCalled();
  });

  it('counts accepted requests on departed trips as stuck', async () => {
    const { service, requestsModel, tripsModel } = await setup();
    const departedTripId = new Types.ObjectId();
    const scheduledTripId = new Types.ObjectId();
    requestsModel.find
      .mockReturnValueOnce(
        query([
          { tripId: departedTripId },
          { tripId: scheduledTripId },
          { tripId: new Types.ObjectId() }, // missing trip counts too
        ]),
      )
      .mockReturnValue(query([])); // capacityReservations path unused here
    tripsModel.find.mockReturnValue(
      query([
        {
          _id: departedTripId,
          status: TripStatus.IN_PROGRESS,
          departureTime: new Date(),
        },
        {
          _id: scheduledTripId,
          status: TripStatus.SCHEDULED,
          departureTime: new Date(Date.now() + 3_600_000),
        },
      ]),
    );

    const overview = await service.overview();

    expect(overview.stuck.acceptedOnDepartedTrips).toBe(2);
  });
});

describe('AdminService users', () => {
  it('paginates and maps AdminUser including isActive default', async () => {
    const { service, usersModel } = await setup();
    const userId = new Types.ObjectId();
    const legacy = {
      _id: userId,
      email: 'a@b.c',
      role: UserRole.SHIPPER,
      name: 'A',
      phone: '+963900000000',
      // no isActive: legacy documents count as active
      ratingAvg: null,
      ratingCount: 0,
      get: () => new Date('2026-01-01'),
    };
    usersModel.find.mockReturnValue(query([legacy]));
    usersModel.countDocuments.mockReturnValue(query(1));

    const result = await service.listUsers(page<AdminUsersQueryDto>());

    expect(result).toEqual(
      expect.objectContaining({ page: 1, limit: 20, total: 1 }),
    );
    expect(result.items[0]).toEqual(
      expect.objectContaining({
        id: userId.toString(),
        email: 'a@b.c',
        isActive: true,
        phone: '+963900000000',
      }),
    );
    expect(usersModel.find).toHaveBeenCalledWith({});
  });

  it('applies role, isActive and q filters', async () => {
    const { service, usersModel } = await setup();
    await service.listUsers(
      page<AdminUsersQueryDto>({ role: UserRole.DRIVER, isActive: 'false', q: 'ali' }),
    );

    const filter = usersModel.find.mock.calls[0]![0] as Record<string, unknown>;
    expect(filter.role).toBe(UserRole.DRIVER);
    expect(filter.isActive).toBe(false);
    expect(filter.$or).toEqual([
      { name: expect.any(RegExp) },
      { email: expect.any(RegExp) },
    ]);
    const regex = (filter.$or as { name: RegExp }[])[0]!.name;
    expect(regex.source).toBe('ali');
    expect(regex.flags).toBe('i');
    expect(regex.test('ALI')).toBe(true);
    expect(regex.test('halil')).toBe(true); // substring match
    expect(regex.test('bob')).toBe(false);
  });

  it('treats isActive=true as "not explicitly disabled"', async () => {
    const { service, usersModel } = await setup();
    await service.listUsers(page<AdminUsersQueryDto>({ isActive: 'true' }));
    expect(usersModel.find).toHaveBeenCalledWith({
      isActive: { $ne: false },
    });
  });

  it('returns 404 USER_NOT_FOUND for a missing user', async () => {
    const { service } = await setup();
    await expect(service.getUser(new Types.ObjectId().toString())).rejects.toMatchObject({
      status: 404,
      response: expect.objectContaining({ code: 'USER_NOT_FOUND' }),
    });
  });
});

describe('AdminService trips and loads', () => {
  it('searches trips by stop city name through the cities collection', async () => {
    const { service, tripsModel, citiesModel, tripsService } = await setup();
    const cityId = new Types.ObjectId();
    citiesModel.find.mockReturnValue(query([{ _id: cityId }]));
    tripsService.serializeTrips.mockResolvedValue([{ id: 't1' }]);
    tripsModel.find.mockReturnValue(query([]));

    const result = await service.listTrips(page<AdminTripsQueryDto>({ q: 'lattakia' }));

    expect(citiesModel.find).toHaveBeenCalledWith({
      name: expect.any(RegExp),
    });
    expect(tripsModel.find).toHaveBeenCalledWith({
      'stops.cityId': { $in: [cityId] },
    });
    expect(tripsService.serializeTrips).toHaveBeenCalledWith([], {
      includeDriverPhone: true,
    });
    expect(result.items).toEqual([{ id: 't1' }]);
  });

  it('returns an empty page when the trip search matches no city', async () => {
    const { service, tripsModel } = await setup();
    const result = await service.listTrips(page<AdminTripsQueryDto>({ q: 'nowhere' }));
    expect(tripsModel.find).not.toHaveBeenCalled();
    expect(result).toEqual({ items: [], page: 1, limit: 20, total: 0 });
  });

  it('includes every request on GET /admin/trips/:id', async () => {
    const { service, tripsModel, requestsModel, requestsService, tripsService } =
      await setup();
    const tripId = new Types.ObjectId();
    tripsModel.findById.mockReturnValue(query({ _id: tripId }));
    const requestDoc = { _id: new Types.ObjectId() };
    requestsModel.find.mockReturnValue(query([requestDoc]));
    tripsService.serializeTrips.mockResolvedValue([{ id: tripId.toString() }]);
    requestsService.adminSerialize.mockResolvedValue([{ id: 'r1' }]);

    const result = await service.getTrip(tripId.toString());

    expect(result.requests).toEqual([{ id: 'r1' }]);
    expect(requestsService.adminSerialize).toHaveBeenCalledWith([requestDoc]);
    expect(tripsService.serializeTrips).toHaveBeenCalledWith(
      [{ _id: tripId }],
      { includeDriverPhone: true },
    );
  });

  it('returns 404 TRIP_NOT_FOUND for a missing trip', async () => {
    const { service } = await setup();
    await expect(
      service.getTrip(new Types.ObjectId().toString()),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'TRIP_NOT_FOUND' }),
    });
  });

  it('filters loads by status, owner and productType/notes text', async () => {
    const { service, loadsModel, loadsService } = await setup();
    loadsService.serializeLoads.mockResolvedValue([{ id: 'l1' }]);
    const ownerId = new Types.ObjectId().toString();

    await service.listLoads(
      page<AdminLoadsQueryDto>({ status: LoadStatus.OPEN, ownerId, q: 'tomato' }),
    );

    const filter = loadsModel.find.mock.calls[0]![0] as Record<string, unknown>;
    expect(filter.status).toBe(LoadStatus.OPEN);
    expect(filter.ownerId).toEqual(new Types.ObjectId(ownerId));
    expect(filter.$or).toEqual([
      { productType: expect.any(RegExp) },
      { notes: expect.any(RegExp) },
    ]);
  });
});

describe('AdminService requests and ratings', () => {
  it('builds the locked filter for locked=true', async () => {
    const { service, requestsModel, requestsService } = await setup();
    const before = Date.now();

    await service.listRequests(
      page<AdminRequestsQueryDto>({ locked: 'true', status: RequestStatus.ACCEPTED, tripId: new Types.ObjectId().toString() }),
    );

    const filter = requestsModel.find.mock.calls[0]![0] as {
      status: RequestStatus;
      deliveryAttempts: { $gte: number };
      deliveryAttemptsWindowStart: { $gte: Date };
      tripId: Types.ObjectId;
    };
    expect(filter.status).toBe(RequestStatus.ACCEPTED);
    expect(filter.deliveryAttempts.$gte).toBe(5);
    const windowStart = filter.deliveryAttemptsWindowStart.$gte.getTime();
    expect(windowStart).toBeGreaterThanOrEqual(before - 15 * 60 * 1000 - 1000);
    expect(windowStart).toBeLessThanOrEqual(Date.now() - 15 * 60 * 1000 + 1000);
    expect(requestsService.adminSerialize).toHaveBeenCalled();
  });

  it('delegates GET /admin/requests/:id to the admin serializer', async () => {
    const { service, requestsService } = await setup();
    requestsService.adminFindOne.mockResolvedValue({ id: 'r1' });
    const result = await service.getRequest(new Types.ObjectId().toString());
    expect(result).toEqual({ id: 'r1' });
    expect(requestsService.adminFindOne).toHaveBeenCalled();
  });

  it('paginates ratings with from/to user summaries', async () => {
    const { service, ratingsModel, usersModel } = await setup();
    const fromId = new Types.ObjectId();
    const toId = new Types.ObjectId();
    const ratingId = new Types.ObjectId();
    ratingsModel.find.mockReturnValue(
      query([
        {
          _id: ratingId,
          requestId: new Types.ObjectId(),
          fromUserId: fromId,
          toUserId: toId,
          score: 5,
          comment: 'On time',
          get: () => new Date('2026-02-01'),
        },
      ]),
    );
    ratingsModel.countDocuments.mockReturnValue(query(1));
    usersModel.find.mockReturnValue(
      query([
        { _id: fromId, name: 'Shipper', role: UserRole.SHIPPER },
        { _id: toId, name: 'Driver', role: UserRole.DRIVER },
      ]),
    );

    const result = await service.listRatings(page<AdminRatingsQueryDto>());

    expect(result.total).toBe(1);
    expect(result.items[0]).toEqual(
      expect.objectContaining({
        id: ratingId.toString(),
        score: 5,
        comment: 'On time',
        fromUser: { id: fromId.toString(), name: 'Shipper', role: 'shipper' },
        toUser: { id: toId.toString(), name: 'Driver', role: 'driver' },
      }),
    );
  });
});

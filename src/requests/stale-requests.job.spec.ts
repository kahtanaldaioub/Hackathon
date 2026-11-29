import { Logger } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import { Types } from 'mongoose';
import { vi } from 'vitest';
import { LoadStatus, RequestStatus, TripStatus } from '../database/enums.js';
import { Load } from '../database/schemas/load.schema.js';
import { TransportRequest } from '../database/schemas/request.schema.js';
import { Trip } from '../database/schemas/trip.schema.js';
import { StaleRequestsJob } from './stale-requests.job.js';

function query<T>(value: T) {
  const result = {
    exec: vi.fn().mockResolvedValue(value),
    select: vi.fn(),
    lean: vi.fn(),
  };
  result.select.mockReturnValue(result);
  result.lean.mockReturnValue(result);
  return result;
}

function write(modifiedCount: number) {
  return { exec: vi.fn().mockResolvedValue({ modifiedCount }) };
}

const now = new Date('2026-12-01T06:00:00.000Z');
const hours = (n: number) => new Date(now.getTime() + n * 3_600_000);

describe('StaleRequestsJob', () => {
  const requestsModel = {
    find: vi.fn(),
    updateOne: vi.fn(),
    db: { startSession: vi.fn() },
  };
  const loadsModel = { updateOne: vi.fn() };
  const tripsModel = { find: vi.fn() };
  let job: StaleRequestsJob;

  const leftTrip = {
    _id: new Types.ObjectId(),
    status: TripStatus.SCHEDULED,
    departureTime: hours(-1),
  };
  const startedTrip = {
    _id: new Types.ObjectId(),
    status: TripStatus.IN_PROGRESS,
    departureTime: hours(2),
  };
  const upcomingTrip = {
    _id: new Types.ObjectId(),
    status: TripStatus.SCHEDULED,
    departureTime: hours(3),
  };
  const pendingOn = (trip: { _id: Types.ObjectId }) => ({
    _id: new Types.ObjectId(),
    tripId: trip._id,
    loadId: new Types.ObjectId(),
  });

  beforeEach(async () => {
    vi.resetAllMocks();
    requestsModel.db.startSession.mockResolvedValue({
      withTransaction: (work: () => Promise<unknown>) => work(),
      endSession: vi.fn(),
    });

    const moduleRef = await Test.createTestingModule({
      providers: [
        StaleRequestsJob,
        {
          provide: getModelToken(TransportRequest.name),
          useValue: requestsModel,
        },
        { provide: getModelToken(Load.name), useValue: loadsModel },
        { provide: getModelToken(Trip.name), useValue: tripsModel },
      ],
    }).compile();
    job = moduleRef.get(StaleRequestsJob);
  });

  it('does nothing when no request is pending', async () => {
    requestsModel.find.mockReturnValue(query([]));

    await expect(job.closeStaleRequests(now)).resolves.toBe(0);
    expect(tripsModel.find).not.toHaveBeenCalled();
    expect(requestsModel.updateOne).not.toHaveBeenCalled();
  });

  it('rejects pending requests on trips that left and reopens their loads', async () => {
    const onLeft = pendingOn(leftTrip);
    const onStarted = pendingOn(startedTrip);
    const onUpcoming = pendingOn(upcomingTrip);
    requestsModel.find.mockReturnValue(query([onLeft, onStarted, onUpcoming]));
    tripsModel.find.mockReturnValue(
      query([leftTrip, startedTrip, upcomingTrip]),
    );
    requestsModel.updateOne.mockReturnValue(write(1));
    loadsModel.updateOne.mockReturnValue(write(1));

    await expect(job.closeStaleRequests(now)).resolves.toBe(2);

    expect(requestsModel.find).toHaveBeenCalledWith({
      status: RequestStatus.PENDING,
    });
    expect(requestsModel.updateOne).toHaveBeenCalledTimes(2);
    for (const request of [onLeft, onStarted]) {
      expect(requestsModel.updateOne).toHaveBeenCalledWith(
        { _id: request._id, status: RequestStatus.PENDING },
        { $set: { status: RequestStatus.REJECTED } },
        expect.objectContaining({ session: expect.anything() }),
      );
      expect(loadsModel.updateOne).toHaveBeenCalledWith(
        { _id: request.loadId, activeRequestId: request._id },
        { $set: { status: LoadStatus.OPEN, activeRequestId: null } },
        expect.objectContaining({ session: expect.anything() }),
      );
    }
  });

  it('rejects requests whose trip was deleted', async () => {
    const orphan = pendingOn({ _id: new Types.ObjectId() });
    requestsModel.find.mockReturnValue(query([orphan]));
    tripsModel.find.mockReturnValue(query([]));
    requestsModel.updateOne.mockReturnValue(write(1));
    loadsModel.updateOne.mockReturnValue(write(1));

    await expect(job.closeStaleRequests(now)).resolves.toBe(1);
  });

  it('leaves the load alone when the driver answered in the meantime', async () => {
    requestsModel.find.mockReturnValue(query([pendingOn(leftTrip)]));
    tripsModel.find.mockReturnValue(query([leftTrip]));
    // The request is no longer pending (e.g. just accepted).
    requestsModel.updateOne.mockReturnValue(write(0));

    await expect(job.closeStaleRequests(now)).resolves.toBe(0);
    expect(loadsModel.updateOne).not.toHaveBeenCalled();
  });

  it('logs and swallows errors so the schedule keeps running', async () => {
    const logError = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    requestsModel.find.mockImplementation(() => {
      throw new Error('connection lost');
    });

    await expect(job.handleCron()).resolves.toBeUndefined();
    expect(logError).toHaveBeenCalledWith(
      'Stale request cleanup failed',
      expect.stringContaining('connection lost'),
    );
    logError.mockRestore();
  });
});

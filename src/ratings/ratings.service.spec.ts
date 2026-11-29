import { getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import { Types } from 'mongoose';
import { vi } from 'vitest';
import { RequestStatus } from '../database/enums.js';
import { Rating } from '../database/schemas/rating.schema.js';
import { TransportRequest } from '../database/schemas/request.schema.js';
import { User } from '../users/schemas/user.schema.js';
import { RatingsService } from './ratings.service.js';

const exec = <T>(value: T) => ({ exec: vi.fn().mockResolvedValue(value) });

async function setup(status: RequestStatus) {
  const shipperId = new Types.ObjectId();
  const driverId = new Types.ObjectId();
  const request = { _id: new Types.ObjectId(), shipperId, driverId, status };

  const ratingsModel = {
    create: vi.fn().mockImplementation(async (values: object) => ({
      ...values,
      _id: new Types.ObjectId(),
      get: () => new Date('2026-12-02T10:00:00.000Z'),
    })),
    aggregate: vi.fn().mockReturnValue(exec([{ avg: 4.5, count: 2 }])),
  };
  const requestsModel = { findById: vi.fn().mockReturnValue(exec(request)) };
  const usersModel = { updateOne: vi.fn().mockReturnValue(exec({})) };

  const module = await Test.createTestingModule({
    providers: [
      RatingsService,
      { provide: getModelToken(Rating.name), useValue: ratingsModel },
      {
        provide: getModelToken(TransportRequest.name),
        useValue: requestsModel,
      },
      { provide: getModelToken(User.name), useValue: usersModel },
    ],
  }).compile();

  return {
    service: module.get(RatingsService),
    shipperId: shipperId.toString(),
    driverId,
    requestId: request._id.toString(),
    ratingsModel,
    usersModel,
  };
}

describe('RatingsService', () => {
  it("lets the shipper rate the driver and refreshes the driver's average", async () => {
    const {
      service,
      shipperId,
      driverId,
      requestId,
      ratingsModel,
      usersModel,
    } = await setup(RequestStatus.DELIVERED);

    const rating = await service.rate(shipperId, requestId, {
      score: 5,
      comment: 'on time',
    });

    expect(rating).toMatchObject({ requestId, score: 5, comment: 'on time' });
    expect(ratingsModel.create).toHaveBeenCalledWith(
      expect.objectContaining({ toUserId: driverId }),
    );
    expect(usersModel.updateOne).toHaveBeenCalledWith(
      { _id: driverId },
      { $set: { ratingAvg: 4.5, ratingCount: 2 } },
    );
  });

  it('refuses requests that are not delivered yet', async () => {
    const { service, shipperId, requestId } = await setup(
      RequestStatus.ACCEPTED,
    );

    await expect(
      service.rate(shipperId, requestId, { score: 5 }),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'NOT_DELIVERED' }),
    });
  });

  it('refuses people who are not part of the request', async () => {
    const { service, requestId } = await setup(RequestStatus.DELIVERED);

    await expect(
      service.rate(new Types.ObjectId().toString(), requestId, { score: 3 }),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'FORBIDDEN' }),
    });
  });

  it('refuses a second rating of the same request', async () => {
    const { service, shipperId, requestId, ratingsModel } = await setup(
      RequestStatus.DELIVERED,
    );
    ratingsModel.create.mockRejectedValue({ code: 11000 });

    await expect(
      service.rate(shipperId, requestId, { score: 4 }),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'ALREADY_RATED' }),
    });
  });
});

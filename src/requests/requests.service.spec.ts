import { Test } from '@nestjs/testing';
import { getModelToken } from '@nestjs/mongoose';
import { Types } from 'mongoose';
import { vi } from 'vitest';
import { RequestStatus, TripStatus } from '../database/enums.js';
import { City } from '../database/schemas/city.schema.js';
import { Load, type LoadDocument } from '../database/schemas/load.schema.js';
import {
  TransportRequest,
  type TransportRequestDocument,
} from '../database/schemas/request.schema.js';
import { Trip, type TripDocument } from '../database/schemas/trip.schema.js';
import { User } from '../users/schemas/user.schema.js';
import { Rating } from '../database/schemas/rating.schema.js';
import { RequestsService } from './requests.service.js';

function query<T>(value: T) {
  const result = {
    exec: vi.fn().mockResolvedValue(value),
    select: vi.fn(),
    session: vi.fn(),
  };
  result.select.mockReturnValue(result);
  result.session.mockReturnValue(result);
  return result;
}

function setup(
  options: {
    reservedWeight?: number;
    requestStatus?: RequestStatus;
    updatedStatus?: RequestStatus;
    deliveryCode?: string | null;
    deliveryAttempts?: number;
    deliveryAttemptsWindowStart?: Date | null;
  } = {},
) {
  const shipperId = new Types.ObjectId();
  const driverId = new Types.ObjectId();
  const loadId = new Types.ObjectId();
  const tripId = new Types.ObjectId();
  const pickupCityId = new Types.ObjectId();
  const dropoffCityId = new Types.ObjectId();
  const requestId = new Types.ObjectId();
  const pickupStopId = new Types.ObjectId();
  const dropoffStopId = new Types.ObjectId();
  const now = new Date('2026-12-01T06:00:00.000Z');

  const request = {
    _id: requestId,
    loadId,
    tripId,
    shipperId,
    driverId,
    pickupStopId,
    dropoffStopId,
    pickupOrder: 0,
    dropoffOrder: 1,
    productType: 'tomatoes',
    weightKg: 700,
    pricePerKg: 10,
    totalPrice: 7000,
    status: options.requestStatus ?? RequestStatus.PENDING,
    deliveryCode: options.deliveryCode ?? null,
    deliveryAttempts: options.deliveryAttempts ?? 0,
    deliveryAttemptsWindowStart: options.deliveryAttemptsWindowStart ?? null,
    acceptedAt: null,
    deliveredAt: null,
    get: () => now,
  } as unknown as TransportRequestDocument;
  const load = {
    _id: loadId,
    activeRequestId: requestId,
  } as LoadDocument;
  const trip = {
    _id: tripId,
    capacityKg: 1000,
    status: TripStatus.SCHEDULED,
    driverId,
    stops: [
      {
        _id: pickupStopId,
        order: 0,
        cityId: pickupCityId,
        expectedTime: now,
      },
      {
        _id: dropoffStopId,
        order: 1,
        cityId: dropoffCityId,
        expectedTime: new Date(now.getTime() + 3_600_000),
      },
    ],
  } as unknown as TripDocument;
  const updatedRequest = {
    _id: requestId,
    loadId,
    tripId,
    shipperId,
    driverId,
    pickupStopId,
    dropoffStopId,
    pickupOrder: 0,
    dropoffOrder: 1,
    productType: 'tomatoes',
    weightKg: 700,
    pricePerKg: 10,
    totalPrice: 7000,
    status: options.updatedStatus ?? RequestStatus.ACCEPTED,
    deliveryCode:
      options.updatedStatus === RequestStatus.DELIVERED
        ? (options.deliveryCode ?? '048213')
        : (options.deliveryCode ?? null),
    deliveryAttempts: 0,
    deliveryAttemptsWindowStart: null,
    acceptedAt: options.updatedStatus === RequestStatus.ACCEPTED ? now : null,
    deliveredAt: options.updatedStatus === RequestStatus.DELIVERED ? now : null,
    get: () => now,
  } as unknown as TransportRequestDocument;
  const reservations =
    options.reservedWeight === undefined
      ? []
      : [
          {
            tripId,
            pickupOrder: 0,
            dropoffOrder: 1,
            weightKg: options.reservedWeight,
            status: RequestStatus.ACCEPTED,
          },
        ];
  const pickupCity = { _id: pickupCityId, name: 'Pickup' };
  const dropoffCity = { _id: dropoffCityId, name: 'Dropoff' };
  const driver = {
    _id: driverId,
    name: 'Driver',
    phone: '+963900000001',
    ratingAvg: null,
    ratingCount: 0,
  };
  const shipper = {
    _id: shipperId,
    name: 'Shipper',
    phone: '+963900000002',
    ratingAvg: null,
    ratingCount: 0,
  };
  const session = {
    withTransaction: vi.fn(async (callback: () => Promise<void>) => callback()),
    endSession: vi.fn().mockResolvedValue(undefined),
  };
  const loadUpdate = query({ modifiedCount: 1 });
  const attemptUpdate = query({ modifiedCount: 1 });
  const requestUpdate = query(updatedRequest);
  const requestModel = {
    db: { startSession: vi.fn().mockResolvedValue(session) },
    findById: vi.fn().mockReturnValue(query(request)),
    find: vi.fn().mockReturnValue(query(reservations)),
    updateOne: vi.fn().mockReturnValue(attemptUpdate),
    findOneAndUpdate: vi.fn().mockReturnValue(requestUpdate),
  };
  const loadModel = {
    findById: vi.fn().mockReturnValue(query(load)),
    updateOne: vi.fn().mockReturnValue(loadUpdate),
  };
  const tripModel = {
    findById: vi.fn().mockReturnValue(query(trip)),
    find: vi.fn().mockReturnValue(query([trip])),
    collection: {
      updateOne: vi.fn().mockResolvedValue({ matchedCount: 1 }),
    },
  };
  const userModel = {
    find: vi.fn().mockReturnValue(query([driver, shipper])),
  };
  const cityModel = {
    find: vi.fn().mockReturnValue(query([pickupCity, dropoffCity])),
  };

  return {
    actorId: driverId.toString(),
    shipperId: shipperId.toString(),
    requestId: requestId.toString(),
    request,
    requestModel,
    requestUpdate,
    attemptUpdate,
    loadModel,
    loadUpdate,
    tripModel,
    session,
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
          { provide: getModelToken(User.name), useValue: userModel },
          { provide: getModelToken(City.name), useValue: cityModel },
          {
            provide: getModelToken(Rating.name),
            useValue: { findOne: vi.fn().mockReturnValue(query(null)) },
          },
        ],
      }).compile();
      return { service: module.get(RequestsService), module };
    },
  };
}

describe('RequestsService actions', () => {
  it('rechecks capacity transactionally and hides the delivery code from the driver', async () => {
    const state = setup();
    const { service, module } = await state.createService();

    const response = await service.update(
      state.actorId,
      state.requestId,
      RequestStatus.ACCEPTED,
    );

    expect(response.status).toBe(RequestStatus.ACCEPTED);
    expect(response.deliveryCode).toBeNull();
    expect(state.requestModel.findOneAndUpdate).toHaveBeenCalled();
    expect(state.requestModel.findOneAndUpdate).toHaveBeenCalledWith(
      expect.any(Object),
      expect.objectContaining({
        $set: expect.objectContaining({
          deliveryCode: expect.stringMatching(/^\d{6}$/),
        }),
      }),
      expect.any(Object),
    );
    expect(state.requestUpdate.select).toHaveBeenCalledWith('+deliveryCode');
    expect(state.loadUpdate.exec).toHaveBeenCalled();
    expect(state.tripModel.collection.updateOne).toHaveBeenCalledWith(
      {
        _id: expect.anything(),
        status: TripStatus.SCHEDULED,
        departureTime: { $gt: expect.any(Date) },
      },
      { $inc: { __v: 1 } },
      expect.objectContaining({ session: state.session }),
    );
    expect(state.session.withTransaction).toHaveBeenCalled();
    expect(state.session.endSession).toHaveBeenCalled();
    await module.close();
  });

  it('rejects acceptance when the current accepted reservations exhaust capacity', async () => {
    const state = setup({ reservedWeight: 400 });
    const { service, module } = await state.createService();
    await expect(
      service.update(state.actorId, state.requestId, RequestStatus.ACCEPTED),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'CAPACITY_EXCEEDED' }),
    });
    expect(state.requestModel.findOneAndUpdate).not.toHaveBeenCalled();
    expect(state.loadModel.updateOne).not.toHaveBeenCalled();
    await module.close();
  });

  it('refuses to accept once the trip has left or is no longer scheduled', async () => {
    const state = setup();
    // The lock only matches a scheduled trip whose departure is still ahead.
    state.tripModel.collection.updateOne.mockResolvedValue({ matchedCount: 0 });
    const { service, module } = await state.createService();

    await expect(
      service.update(state.actorId, state.requestId, RequestStatus.ACCEPTED),
    ).rejects.toMatchObject({
      status: 409,
      response: expect.objectContaining({
        code: 'INVALID_STATUS_TRANSITION',
      }),
    });
    expect(state.requestModel.findOneAndUpdate).not.toHaveBeenCalled();
    expect(state.loadModel.updateOne).not.toHaveBeenCalled();
    await module.close();
  });

  it('still lets the driver reject a request after the trip has left', async () => {
    const state = setup({ updatedStatus: RequestStatus.REJECTED });
    state.tripModel.collection.updateOne.mockResolvedValue({ matchedCount: 0 });
    const { service, module } = await state.createService();

    const response = await service.update(
      state.actorId,
      state.requestId,
      RequestStatus.REJECTED,
    );

    expect(response.status).toBe(RequestStatus.REJECTED);
    expect(state.tripModel.collection.updateOne).not.toHaveBeenCalled();
    expect(state.loadUpdate.exec).toHaveBeenCalled();
    await module.close();
  });

  it('allows the shipper to cancel a pending request', async () => {
    const state = setup({ updatedStatus: RequestStatus.CANCELLED });
    const { service, module } = await state.createService();

    const response = await service.cancelRequest(
      { role: 'shipper', userId: state.shipperId },
      state.requestId,
    );

    expect(response.status).toBe(RequestStatus.CANCELLED);
    expect(response.deliveryCode).toBeNull();
    expect(response.driver.phone).toBeNull();
    expect(response.shipper.phone).toBeNull();
    expect(state.tripModel.collection.updateOne).not.toHaveBeenCalled();
    expect(state.loadUpdate.exec).toHaveBeenCalled();
    await module.close();
  });

  it('lets the shipper cancel an accepted request while the trip is scheduled', async () => {
    const state = setup({
      requestStatus: RequestStatus.ACCEPTED,
      updatedStatus: RequestStatus.CANCELLED,
      deliveryCode: '048213',
    });
    const { service, module } = await state.createService();

    const response = await service.cancelRequest(
      { role: 'shipper', userId: state.shipperId },
      state.requestId,
    );

    expect(response.status).toBe(RequestStatus.CANCELLED);
    expect(response.deliveryCode).toBeNull();
    expect(response.driver.phone).toBeNull();
    expect(response.shipper.phone).toBeNull();
    expect(state.requestModel.findOneAndUpdate).toHaveBeenCalledWith(
      { _id: expect.anything(), status: RequestStatus.ACCEPTED },
      {
        $set: expect.objectContaining({
          status: RequestStatus.CANCELLED,
          cancelledBy: 'shipper',
          deliveryCode: null,
          deliveryAttempts: 0,
          deliveryAttemptsWindowStart: null,
        }),
      },
      expect.any(Object),
    );
    // Same trip lock as accept: scheduled + departure still ahead.
    expect(state.tripModel.collection.updateOne).toHaveBeenCalledWith(
      {
        _id: expect.anything(),
        status: TripStatus.SCHEDULED,
        departureTime: { $gt: expect.any(Date) },
      },
      { $inc: { __v: 1 } },
      expect.objectContaining({ session: state.session }),
    );
    // Load goes back to open with the active request cleared.
    expect(state.loadModel.updateOne).toHaveBeenCalledWith(
      expect.any(Object),
      {
        $set: { status: 'open', activeRequestId: null },
      },
      expect.objectContaining({ session: state.session }),
    );
    await module.close();
  });

  it('lets the driver on the trip cancel an accepted request while scheduled', async () => {
    const state = setup({
      requestStatus: RequestStatus.ACCEPTED,
      updatedStatus: RequestStatus.CANCELLED,
    });
    const { service, module } = await state.createService();

    const response = await service.cancelRequest(
      { role: 'driver', userId: state.actorId },
      state.requestId,
    );

    expect(response.status).toBe(RequestStatus.CANCELLED);
    expect(state.requestModel.findOneAndUpdate).toHaveBeenCalledWith(
      expect.any(Object),
      expect.objectContaining({
        $set: expect.objectContaining({ cancelledBy: 'driver' }),
      }),
      expect.any(Object),
    );
    await module.close();
  });

  it('refuses shipper and driver cancels of an accepted request once the trip has left', async () => {
    for (const role of ['shipper', 'driver'] as const) {
      const state = setup({
        requestStatus: RequestStatus.ACCEPTED,
        updatedStatus: RequestStatus.CANCELLED,
      });
      state.tripModel.collection.updateOne.mockResolvedValue({
        matchedCount: 0,
      });
      const { service, module } = await state.createService();
      const userId =
        role === 'shipper' ? state.shipperId : state.actorId;

      await expect(
        service.cancelRequest({ role, userId }, state.requestId),
      ).rejects.toMatchObject({
        status: 409,
        response: expect.objectContaining({
          code: 'INVALID_STATUS_TRANSITION',
        }),
      });
      expect(state.requestModel.findOneAndUpdate).not.toHaveBeenCalled();
      expect(state.loadModel.updateOne).not.toHaveBeenCalled();
      await module.close();
    }
  });

  it('lets an admin cancel an accepted request even after the trip has left', async () => {
    const state = setup({
      requestStatus: RequestStatus.ACCEPTED,
      updatedStatus: RequestStatus.CANCELLED,
    });
    state.tripModel.collection.updateOne.mockResolvedValue({
      matchedCount: 0,
    });
    const { service, module } = await state.createService();

    const response = await service.cancelRequest(
      { role: 'admin', userId: new Types.ObjectId().toString() },
      state.requestId,
    );

    expect(response.status).toBe(RequestStatus.CANCELLED);
    // Admin path takes no scheduled-trip lock.
    expect(state.tripModel.collection.updateOne).not.toHaveBeenCalled();
    expect(state.requestModel.findOneAndUpdate).toHaveBeenCalledWith(
      expect.any(Object),
      expect.objectContaining({
        $set: expect.objectContaining({ cancelledBy: 'admin' }),
      }),
      expect.any(Object),
    );
    await module.close();
  });

  it('lets an admin cancel a pending request', async () => {
    const state = setup({ updatedStatus: RequestStatus.CANCELLED });
    const { service, module } = await state.createService();

    const response = await service.cancelRequest(
      { role: 'admin', userId: new Types.ObjectId().toString() },
      state.requestId,
    );

    expect(response.status).toBe(RequestStatus.CANCELLED);
    await module.close();
  });

  it('refuses a driver cancelling a pending request', async () => {
    const state = setup({ updatedStatus: RequestStatus.CANCELLED });
    const { service, module } = await state.createService();

    await expect(
      service.cancelRequest(
        { role: 'driver', userId: state.actorId },
        state.requestId,
      ),
    ).rejects.toMatchObject({
      status: 409,
      response: expect.objectContaining({
        code: 'INVALID_STATUS_TRANSITION',
      }),
    });
    expect(state.requestModel.findOneAndUpdate).not.toHaveBeenCalled();
    await module.close();
  });

  it('rejects cancels by the wrong shipper or driver with 403', async () => {
    const state = setup({ updatedStatus: RequestStatus.CANCELLED });
    const { service, module } = await state.createService();
    const stranger = new Types.ObjectId().toString();

    await expect(
      service.cancelRequest({ role: 'shipper', userId: stranger }, state.requestId),
    ).rejects.toMatchObject({
      status: 403,
      response: expect.objectContaining({ code: 'LOAD_NOT_YOURS' }),
    });
    await expect(
      service.cancelRequest({ role: 'driver', userId: stranger }, state.requestId),
    ).rejects.toMatchObject({
      status: 403,
      response: expect.objectContaining({ code: 'FORBIDDEN' }),
    });
    await module.close();
  });

  it('rejects cancelling a delivered or rejected request', async () => {
    for (const requestStatus of [
      RequestStatus.DELIVERED,
      RequestStatus.REJECTED,
    ]) {
      const state = setup({ requestStatus });
      const { service, module } = await state.createService();

      await expect(
        service.cancelRequest(
          { role: 'admin', userId: new Types.ObjectId().toString() },
          state.requestId,
        ),
      ).rejects.toMatchObject({
        status: 409,
        response: expect.objectContaining({
          code: 'INVALID_STATUS_TRANSITION',
        }),
      });
      await module.close();
    }
  });

  it('loses the race to a concurrent accept or deliver with a guarded 409', async () => {
    for (const requestStatus of [
      RequestStatus.PENDING,
      RequestStatus.ACCEPTED,
    ]) {
      const state = setup({
        requestStatus,
        updatedStatus: RequestStatus.CANCELLED,
      });
      // Another writer already moved the request: the guarded update matches nothing.
      state.requestModel.findOneAndUpdate.mockReturnValue(query(null));
      const { service, module } = await state.createService();

      await expect(
        service.cancelRequest(
          {
            role: requestStatus === RequestStatus.PENDING ? 'shipper' : 'admin',
            userId:
              requestStatus === RequestStatus.PENDING
                ? state.shipperId
                : new Types.ObjectId().toString(),
          },
          state.requestId,
        ),
      ).rejects.toMatchObject({
        status: 409,
        response: expect.objectContaining({
          code: 'INVALID_STATUS_TRANSITION',
        }),
      });
      expect(state.loadModel.updateOne).not.toHaveBeenCalled();
      await module.close();
    }
  });

  it('shows admin viewers both phones but never the delivery code', async () => {
    const state = setup({
      requestStatus: RequestStatus.ACCEPTED,
      deliveryCode: '048213',
    });
    const { service, module } = await state.createService();

    const [view] = await service.adminSerialize([state.request]);

    expect(view!.driver.phone).toBe('+963900000001');
    expect(view!.shipper.phone).toBe('+963900000002');
    expect(view!.deliveryCode).toBeNull();
    await module.close();
  });

  it('shows admin viewers phones even on pending requests', async () => {
    const state = setup({ requestStatus: RequestStatus.PENDING });
    const { service, module } = await state.createService();

    const [view] = await service.adminSerialize([state.request]);

    expect(view!.driver.phone).toBe('+963900000001');
    expect(view!.shipper.phone).toBe('+963900000002');
    await module.close();
  });

  it('delivers an accepted request with the correct code and keeps the code hidden from the driver', async () => {
    const state = setup({
      requestStatus: RequestStatus.ACCEPTED,
      updatedStatus: RequestStatus.DELIVERED,
      deliveryCode: '048213',
    });
    const { service, module } = await state.createService();

    const response = await service.deliver(
      state.actorId,
      state.requestId,
      '048213',
    );

    expect(response.status).toBe(RequestStatus.DELIVERED);
    expect(response.deliveryCode).toBeNull();
    expect(response.shipper.phone).toBe('+963900000002');
    expect(state.loadUpdate.exec).toHaveBeenCalled();
    await module.close();
  });

  it('records incorrect attempts and blocks requests after five attempts in the window', async () => {
    const state = setup({
      requestStatus: RequestStatus.ACCEPTED,
      deliveryCode: '048213',
      deliveryAttempts: 4,
      deliveryAttemptsWindowStart: new Date(Date.now() - 60_000),
    });
    const { service, module } = await state.createService();

    await expect(
      service.deliver(state.actorId, state.requestId, '999999'),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'INVALID_DELIVERY_CODE' }),
    });
    expect(state.requestModel.updateOne).toHaveBeenCalledWith(
      expect.any(Object),
      {
        $set: expect.objectContaining({
          deliveryAttempts: 5,
        }),
      },
      expect.any(Object),
    );
    await module.close();
  });

  it('returns 429 once five incorrect attempts have already occurred in the window', async () => {
    const state = setup({
      requestStatus: RequestStatus.ACCEPTED,
      deliveryCode: '048213',
      deliveryAttempts: 5,
      deliveryAttemptsWindowStart: new Date(Date.now() - 60_000),
    });
    const { service, module } = await state.createService();

    await expect(
      service.deliver(state.actorId, state.requestId, '048213'),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'TOO_MANY_ATTEMPTS' }),
    });
    expect(state.requestModel.updateOne).not.toHaveBeenCalled();
    expect(state.loadModel.updateOne).not.toHaveBeenCalled();
    await module.close();
  });

  it('starts a new attempt window after 15 minutes', async () => {
    const state = setup({
      requestStatus: RequestStatus.ACCEPTED,
      deliveryCode: '048213',
      deliveryAttempts: 5,
      deliveryAttemptsWindowStart: new Date(Date.now() - 16 * 60_000),
    });
    const { service, module } = await state.createService();

    await expect(
      service.deliver(state.actorId, state.requestId, '999999'),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'INVALID_DELIVERY_CODE' }),
    });
    expect(state.requestModel.updateOne).toHaveBeenCalledWith(
      expect.any(Object),
      {
        $set: expect.objectContaining({
          deliveryAttempts: 1,
        }),
      },
      expect.any(Object),
    );
    await module.close();
  });
});

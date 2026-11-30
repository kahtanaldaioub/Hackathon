import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { getConnectionToken, getModelToken } from '@nestjs/mongoose';
import { JwtService } from '@nestjs/jwt';
import { Types } from 'mongoose';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { vi } from 'vitest';
import { AppModule } from './../src/app.module.js';
import { configureApp } from './../src/app.setup.js';
import { AuthSession } from './../src/auth/schemas/auth.schema.js';
import { User, UserRole } from './../src/users/schemas/user.schema.js';
import { AuditLog } from './../src/database/schemas/audit-log.schema.js';
import { City } from './../src/database/schemas/city.schema.js';
import { IdempotencyKey } from './../src/database/schemas/idempotency-key.schema.js';
import { Load } from './../src/database/schemas/load.schema.js';
import { Rating } from './../src/database/schemas/rating.schema.js';
import { hashPassword } from './../src/auth/password-hasher.js';
import { TransportRequest } from './../src/database/schemas/request.schema.js';
import { Trip } from './../src/database/schemas/trip.schema.js';
import { Truck } from './../src/database/schemas/truck.schema.js';
import { AdminService } from './../src/admin/admin.service.js';

describe('AppController (e2e)', () => {
  let app: INestApplication<App>;
  let adminServiceStub: Record<string, ReturnType<typeof vi.fn>>;
  const cities = [
    { id: 'c0', name: 'اللاذقية', nameEn: 'Latakia', corridorOrder: 0 },
    { id: 'c1', name: 'جبلة', nameEn: 'Jableh', corridorOrder: 1 },
  ];

  beforeEach(async () => {
    vi.stubEnv('MONGODB_URI', 'mongodb://127.0.0.1:27017/nest-setup-test');
    vi.stubEnv('OBSERVE_APP_KEY', '');
    vi.stubEnv('OBSERVE_APP_SECRET', '');
    vi.stubEnv(
      'JWT_SECRET',
      'test-only-secret-that-is-at-least-32-characters-long',
    );

    // One query object serves every chain the services use:
    // findOne().select().exec() (login), findById().exec() (me/refresh) and
    // findById().select().lean().exec() (AccountStatusService in the guard).
    const userQuery = (result: unknown) => ({
      select: vi.fn().mockReturnThis(),
      lean: vi.fn().mockReturnThis(),
      exec: vi.fn().mockResolvedValue(result),
    });
    const userModel = {
      findOne: vi.fn().mockImplementation(() =>
        userQuery({ role: 'admin', isActive: true }),
      ),
      findById: vi.fn().mockImplementation(() =>
        userQuery({ role: 'admin', isActive: true }),
      ),
      find: vi.fn().mockImplementation(() => userQuery([])),
    };
    const connection = {
      readyState: 1,
      db: {
        command: vi.fn().mockResolvedValue({ ok: 1 }),
      },
      close: vi.fn().mockResolvedValue(undefined),
    };
    const authSessionModel = {
      create: vi.fn().mockResolvedValue({}),
    };
    const cityModel = {
      deleteMany: vi.fn().mockReturnValue({
        exec: vi.fn().mockResolvedValue({ deletedCount: 0 }),
      }),
      bulkWrite: vi.fn().mockResolvedValue({}),
      find: vi.fn().mockReturnValue({
        sort: vi.fn().mockReturnThis(),
        exec: vi.fn().mockResolvedValue(cities),
      }),
    };

    const moduleBuilder = Test.createTestingModule({
      imports: [AppModule],
    });

    moduleBuilder.overrideProvider(getConnectionToken()).useValue(connection);
    moduleBuilder
      .overrideProvider(getModelToken(User.name))
      .useValue(userModel);
    moduleBuilder
      .overrideProvider(getModelToken(AuthSession.name))
      .useValue(authSessionModel);
    moduleBuilder
      .overrideProvider(getModelToken(City.name))
      .useValue(cityModel);
    const loadModel = {
      create: vi.fn(),
      findById: vi.fn(),
      updateOne: vi.fn(),
      find: vi.fn().mockImplementation(() => ({
        sort: vi.fn().mockReturnThis(),
        exec: vi.fn().mockResolvedValue([]),
      })),
    };
    const idempotencyModel = {
      create: vi.fn(),
      findOne: vi.fn(),
      findById: vi.fn(),
      findOneAndUpdate: vi.fn(),
      deleteOne: vi.fn(),
    };
    // AdminService's internals are unit-tested; here it is stubbed so the
    // e2e journey exercises routing, guards, DTO validation and the
    // audit-log contract shape end to end.
    const adminAuditLog: Record<string, unknown>[] = [];
    adminServiceStub = {
      overview: vi.fn().mockResolvedValue({ users: {}, stuck: {} }),
      listUsers: vi.fn().mockResolvedValue({ items: [], page: 1, limit: 20, total: 0 }),
      getUser: vi.fn(),
      setUserActive: vi.fn(),
      listTrips: vi.fn().mockResolvedValue({ items: [], page: 1, limit: 20, total: 0 }),
      getTrip: vi.fn(),
      updateTripStatus: vi.fn(),
      listLoads: vi.fn().mockResolvedValue({ items: [], page: 1, limit: 20, total: 0 }),
      getLoad: vi.fn(),
      cancelLoad: vi.fn(),
      listRequests: vi.fn().mockResolvedValue({ items: [], page: 1, limit: 20, total: 0 }),
      getRequest: vi.fn(),
      cancelRequest: vi.fn(
        async (
          admin: { id: string },
          id: string,
          reason: string,
        ) => {
          adminAuditLog.push({
            action: 'REQUEST_CANCEL',
            adminId: admin.id,
            targetType: 'request',
            targetId: id,
            reason,
            createdAt: new Date(),
          });
          return { id, status: 'cancelled' };
        },
      ),
      resetDeliveryAttempts: vi.fn(),
      listRatings: vi.fn().mockResolvedValue({ items: [], page: 1, limit: 20, total: 0 }),
      deleteRating: vi.fn(),
      listAuditLog: vi.fn(
        async (query: { action?: string; adminId?: string }) => ({
          items: adminAuditLog.filter(
            (entry) =>
              (query.action === undefined ||
                entry.action === query.action) &&
              (query.adminId === undefined ||
                entry.adminId === query.adminId),
          ),
          page: 1,
          limit: 20,
          total: adminAuditLog.length,
        }),
      ),
    };
    for (const name of [
      Truck.name,
      Trip.name,
      TransportRequest.name,
      Rating.name,
      AuditLog.name,
    ]) {
      moduleBuilder.overrideProvider(getModelToken(name)).useValue({});
    }
    moduleBuilder
      .overrideProvider(getModelToken(IdempotencyKey.name))
      .useValue(idempotencyModel);
    moduleBuilder
      .overrideProvider(AdminService)
      .useValue(adminServiceStub);
    moduleBuilder
      .overrideProvider(getModelToken(Load.name))
      .useValue(loadModel);

    const moduleFixture: TestingModule = await moduleBuilder.compile();
    app = moduleFixture.createNestApplication();
    configureApp(app);
    await app.init();
  });

  it('/ (GET)', () => {
    return request(app.getHttpServer())
      .get('/api')
      .expect(200)
      .expect('Hello World!');
  });

  it('checks application and MongoDB health', async () => {
    const response = await request(app.getHttpServer())
      .get('/api/health')
      .expect(200);

    expect(response.body.status).toBe('ok');
    expect(response.body.details.database.status).toBe('up');
  });

  it('lists corridor cities without an access token', async () => {
    const response = await request(app.getHttpServer())
      .get('/api/cities')
      .expect(200);

    expect(response.body).toEqual(cities);
  });

  it('serves repeated city lists from the cache', async () => {
    const cityModel = app.get<{ find: ReturnType<typeof vi.fn> }>(
      getModelToken(City.name),
    );
    cityModel.find.mockClear();

    for (let i = 0; i < 3; i++) {
      const response = await request(app.getHttpServer())
        .get('/api/cities')
        .expect(200);
      expect(response.body).toEqual(cities);
    }

    expect(cityModel.find).toHaveBeenCalledTimes(1);
  });

  it('serves the OpenAPI document and Swagger UI', async () => {
    const json = await request(app.getHttpServer())
      .get('/api/docs-json')
      .expect(200);
    expect(json.body.openapi).toEqual(expect.any(String));
    expect(Object.keys(json.body.paths)).toEqual(
      expect.arrayContaining([
        '/api/requests',
        '/api/trips',
        '/api/cities',
        '/api/admin/overview',
        '/api/admin/users',
        '/api/admin/trips',
        '/api/admin/loads',
        '/api/admin/requests',
        '/api/admin/ratings',
        '/api/admin/audit-log',
      ]),
    );
    expect(json.body.components.securitySchemes.bearer).toMatchObject({
      type: 'http',
      scheme: 'bearer',
    });
    expect(json.body.paths['/api/requests'].post.security).toEqual([
      { bearer: [] },
    ]);
    expect(json.body.paths['/api/cities'].get.security).toBeUndefined();

    const ui = await request(app.getHttpServer())
      .get('/api/docs')
      .redirects(1)
      .expect(200);
    expect(ui.headers['content-type']).toContain('text/html');
  });

  it('allows CORS only for the known frontends', async () => {
    const allowed = await request(app.getHttpServer())
      .options('/api/cities')
      .set('Origin', 'https://b4f-hackathon-frontend.vercel.app')
      .set('Access-Control-Request-Method', 'GET')
      .expect(204);
    expect(allowed.headers['access-control-allow-origin']).toBe(
      'https://b4f-hackathon-frontend.vercel.app',
    );

    const blocked = await request(app.getHttpServer())
      .options('/api/cities')
      .set('Origin', 'https://evil.example')
      .set('Access-Control-Request-Method', 'GET');
    expect(blocked.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('sends security headers', async () => {
    const response = await request(app.getHttpServer()).get('/api').expect(200);

    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(response.headers['x-powered-by']).toBeUndefined();
  });

  it('rate-limits sign-in attempts', async () => {
    for (let attempt = 0; attempt < 5; attempt++) {
      await request(app.getHttpServer())
        .post('/api/auth/login')
        .send({})
        .expect(400);
    }

    await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({})
      .expect(429);
  });

  it('requires an access token for the profile', () => {
    return request(app.getHttpServer()).get('/api/auth/me').expect(401);
  });

  it('requires an access token for user management', () => {
    return request(app.getHttpServer()).get('/api/users').expect(401);
  });

  it('rejects regular users from user management', async () => {
    const accessToken = await createAccessToken(UserRole.SHIPPER);

    await request(app.getHttpServer())
      .get('/api/users')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(403);
  });

  it('rejects fields not declared in a DTO', async () => {
    const accessToken = await createAccessToken(UserRole.ADMIN);

    const response = await request(app.getHttpServer())
      .post('/api/users')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ unexpected: 'value' })
      .expect(400);

    expect(response.body).toMatchObject({
      statusCode: 400,
      path: '/api/users',
    });
    expect(response.body.timestamp).toEqual(expect.any(String));
  });

  it('rejects login for a disabled account with ACCOUNT_DISABLED', async () => {
    const userModel = app.get<{
      findOne: ReturnType<typeof vi.fn>;
    }>(getModelToken(User.name));
    const query = (result: unknown) => ({
      select: vi.fn().mockReturnThis(),
      lean: vi.fn().mockReturnThis(),
      exec: vi.fn().mockResolvedValue(result),
    });
    const passwordHash = await hashPassword('correct-password');
    userModel.findOne.mockImplementation(() =>
      query({
        _id: new Types.ObjectId(),
        email: 'disabled@example.com',
        passwordHash,
        role: UserRole.SHIPPER,
        name: 'Disabled User',
        phone: '+963900000000',
        isActive: false,
      }),
    );

    const response = await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({ email: 'disabled@example.com', password: 'correct-password' })
      .expect(403);

    expect(response.body.code).toBe('ACCOUNT_DISABLED');
  });

  it('rejects refresh for a disabled account with ACCOUNT_DISABLED', async () => {
    const userModel = app.get<{
      findById: ReturnType<typeof vi.fn>;
    }>(getModelToken(User.name));
    userModel.findById.mockImplementation(() => ({
      select: vi.fn().mockReturnThis(),
      lean: vi.fn().mockReturnThis(),
      exec: vi.fn().mockResolvedValue({
        _id: new Types.ObjectId(),
        email: 'disabled@example.com',
        role: UserRole.SHIPPER,
        name: 'Disabled User',
        isActive: false,
      }),
    }));
    const refreshToken = await app.get(JwtService).signAsync(
      {
        sub: new Types.ObjectId().toString(),
        sid: new Types.ObjectId().toString(),
        tokenType: 'refresh',
      },
      {
        expiresIn: 3600,
        issuer: 'nest-setup',
        audience: 'nest-setup-api',
        algorithm: 'HS256',
      },
    );

    const response = await request(app.getHttpServer())
      .post('/api/auth/refresh')
      .send({ refreshToken })
      .expect(403);

    expect(response.body.code).toBe('ACCOUNT_DISABLED');
  });

  it('rejects an authenticated call for a disabled account', async () => {
    const userModel = app.get<{
      findById: ReturnType<typeof vi.fn>;
    }>(getModelToken(User.name));
    userModel.findById.mockImplementation(() => ({
      select: vi.fn().mockReturnThis(),
      lean: vi.fn().mockReturnThis(),
      exec: vi.fn().mockResolvedValue({ isActive: false }),
    }));
    const accessToken = await createAccessToken(UserRole.SHIPPER);

    const response = await request(app.getHttpServer())
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(403);

    expect(response.body.code).toBe('ACCOUNT_DISABLED');
  });

  it('treats a legacy user without isActive as active', async () => {
    const userModel = app.get<{
      findById: ReturnType<typeof vi.fn>;
    }>(getModelToken(User.name));
    const legacyUser = {
      _id: new Types.ObjectId(),
      email: 'legacy@example.com',
      role: UserRole.SHIPPER,
      name: 'Legacy User',
      phone: '+963911111111',
      // no isActive field at all
    };
    userModel.findById.mockImplementation(() => ({
      select: vi.fn().mockReturnThis(),
      lean: vi.fn().mockReturnThis(),
      exec: vi.fn().mockResolvedValue(legacyUser),
    }));
    const accessToken = await createAccessToken(UserRole.SHIPPER);

    const response = await request(app.getHttpServer())
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);

    expect(response.body).toMatchObject({ email: 'legacy@example.com' });
    expect(response.body).not.toHaveProperty('isActive');
  });

  function mockLoadDoc(overrides: Record<string, unknown> = {}) {
    const loadId = new Types.ObjectId();
    const ownerId = new Types.ObjectId();
    const status = (overrides.status as string) ?? 'open';
    const pickupCityId = new Types.ObjectId();
    const dropoffCityId = new Types.ObjectId();
    return {
      _id: loadId,
      ownerId,
      pickupCityId,
      dropoffCityId,
      status,
      activeRequestId: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      toJSON() {
        return {
          id: loadId.toString(),
          status,
          productType: 'tomatoes',
          weightKg: 100,
          pickupCityId: pickupCityId.toString(),
          dropoffCityId: dropoffCityId.toString(),
          readyTime: new Date().toISOString(),
          notes: null,
          activeRequestId: null,
        };
      },
      ...overrides,
    };
  }

  function stubLoadModel(doc: unknown, modifiedCount = 1) {
    const loadModel = app.get<{
      findById: ReturnType<typeof vi.fn>;
      updateOne: ReturnType<typeof vi.fn>;
      find: ReturnType<typeof vi.fn>;
    }>(getModelToken(Load.name));
    loadModel.findById.mockImplementation(() => ({
      exec: vi.fn().mockResolvedValue(doc),
    }));
    loadModel.updateOne.mockImplementation(() => ({
      exec: vi.fn().mockResolvedValue({ modifiedCount }),
    }));
    return loadModel;
  }

  it('cancels an open load owned by the shipper', async () => {
    const doc = mockLoadDoc();
    const cancelledDoc = {
      ...doc,
      status: 'cancelled',
      toJSON: () => ({ ...doc.toJSON(), status: 'cancelled' }),
    };
    const loadModel = app.get<{
      findById: ReturnType<typeof vi.fn>;
      updateOne: ReturnType<typeof vi.fn>;
    }>(getModelToken(Load.name));
    loadModel.findById
      .mockReturnValueOnce({ exec: vi.fn().mockResolvedValue(doc) })
      .mockReturnValue({ exec: vi.fn().mockResolvedValue(cancelledDoc) });
    loadModel.updateOne.mockReturnValue({
      exec: vi.fn().mockResolvedValue({ modifiedCount: 1 }),
    });
    // serializeLoads reads city._id/name; the shared cities fixture uses
    // id/nameEn for the public /cities endpoint.
    app.get<{ find: ReturnType<typeof vi.fn> }>(getModelToken(City.name)).find
      .mockImplementation(() => ({
        exec: vi.fn().mockResolvedValue([
          { _id: new Types.ObjectId(), name: 'Test City' },
        ]),
      }));
    const token = await createAccessToken(
      UserRole.SHIPPER,
      doc.ownerId.toString(),
    );

    const response = await request(app.getHttpServer())
      .post(`/api/loads/${doc._id.toString()}/cancel`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(response.body.status).toBe('cancelled');
    expect(loadModel.updateOne).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'open', activeRequestId: null }),
      { $set: { status: 'cancelled' } },
    );
  });

  it('rejects cancelling another user\'s load', async () => {
    stubLoadModel(mockLoadDoc());
    const token = await createAccessToken(UserRole.SHIPPER);

    const response = await request(app.getHttpServer())
      .post(`/api/loads/${new Types.ObjectId().toString()}/cancel`)
      .set('Authorization', `Bearer ${token}`)
      .expect(403);

    expect(response.body.code).toBe('LOAD_NOT_YOURS');
  });

  it('returns LOAD_HAS_ACTIVE_REQUEST for an open load with a request', async () => {
    const doc = mockLoadDoc({ activeRequestId: new Types.ObjectId() });
    stubLoadModel(doc, 0);
    const token = await createAccessToken(
      UserRole.SHIPPER,
      doc.ownerId.toString(),
    );

    const response = await request(app.getHttpServer())
      .post(`/api/loads/${doc._id.toString()}/cancel`)
      .set('Authorization', `Bearer ${token}`)
      .expect(409);

    expect(response.body.code).toBe('LOAD_HAS_ACTIVE_REQUEST');
  });

  it('returns INVALID_STATUS_TRANSITION for a matched load', async () => {
    const doc = mockLoadDoc({ status: 'matched' });
    stubLoadModel(doc, 0);
    const token = await createAccessToken(
      UserRole.SHIPPER,
      doc.ownerId.toString(),
    );

    const response = await request(app.getHttpServer())
      .post(`/api/loads/${doc._id.toString()}/cancel`)
      .set('Authorization', `Bearer ${token}`)
      .expect(409);

    expect(response.body.code).toBe('INVALID_STATUS_TRANSITION');
  });

  it('requires an access token for every admin endpoint', async () => {
    for (const path of [
      '/api/admin/overview',
      '/api/admin/users',
      '/api/admin/users/000000000000000000000000',
      '/api/admin/trips',
      '/api/admin/trips/000000000000000000000000',
      '/api/admin/loads',
      '/api/admin/loads/000000000000000000000000',
      '/api/admin/requests',
      '/api/admin/requests/000000000000000000000000',
      '/api/admin/ratings',
      '/api/admin/audit-log',
    ]) {
      await request(app.getHttpServer()).get(path).expect(401);
    }
  });

  it('rejects shippers and drivers from every admin endpoint', async () => {
    for (const role of [UserRole.SHIPPER, UserRole.DRIVER]) {
      const accessToken = await createAccessToken(role);
      for (const path of [
        '/api/admin/overview',
        '/api/admin/users',
        '/api/admin/trips',
        '/api/admin/loads',
        '/api/admin/requests',
        '/api/admin/ratings',
        '/api/admin/audit-log',
      ]) {
        await request(app.getHttpServer())
          .get(path)
          .set('Authorization', `Bearer ${accessToken}`)
          .expect(403);
      }
    }
  });

  it('rejects shippers and drivers from every admin mutation', async () => {
    const id = '000000000000000000000000';
    const mutations: [string, string][] = [
      ['patch', `/api/admin/users/${id}/active`],
      ['patch', `/api/admin/trips/${id}/status`],
      ['post', `/api/admin/loads/${id}/cancel`],
      ['post', `/api/admin/requests/${id}/cancel`],
      ['post', `/api/admin/requests/${id}/reset-delivery-attempts`],
      ['delete', `/api/admin/ratings/${id}`],
    ];
    for (const role of [UserRole.SHIPPER, UserRole.DRIVER]) {
      const accessToken = await createAccessToken(role);
      for (const [method, path] of mutations) {
        await mutationRequest(method, path)
          .set('Authorization', `Bearer ${accessToken}`)
          .send({ reason: 'long enough reason' })
          .expect(403);
      }
    }
  });

  it('requires a valid reason on admin mutations', async () => {
    const accessToken = await createAccessToken(UserRole.ADMIN);
    const id = '000000000000000000000000';

    for (const [method, path, body] of [
      ['patch', `/api/admin/users/${id}/active`, { isActive: false }],
      ['patch', `/api/admin/trips/${id}/status`, { status: 'completed' }],
      ['post', `/api/admin/loads/${id}/cancel`, {}],
      ['post', `/api/admin/requests/${id}/cancel`, { reason: 'no' }],
      ['post', `/api/admin/requests/${id}/reset-delivery-attempts`, {}],
      ['delete', `/api/admin/ratings/${id}`, {}],
    ] as const) {
      await mutationRequest(method, path)
        .set('Authorization', `Bearer ${accessToken}`)
        .send(body)
        .expect(400);
    }
  });

  // --- Admin journey + disabled account (contract 5.11, 1.1) --------------

  it('admin journey: login, overview, cancel a stuck request, audit log', async () => {
    const adminId = new Types.ObjectId();
    const email = 'admin@demo.test';
    const password = 'demo admin password';
    const userModel = app.get<{
      findOne: ReturnType<typeof vi.fn>;
      findById: ReturnType<typeof vi.fn>;
    }>(getModelToken(User.name));
    const adminDoc = {
      _id: adminId,
      email,
      passwordHash: await hashPassword(password),
      role: UserRole.ADMIN,
      name: 'Admin',
      isActive: true,
    };
    const chain = (doc: unknown) => ({
      select: vi.fn().mockReturnThis(),
      lean: vi.fn().mockReturnThis(),
      exec: vi.fn().mockResolvedValue(doc),
    });
    userModel.findOne.mockImplementation(() => chain(adminDoc));
    userModel.findById.mockImplementation(() => chain(adminDoc));

    // 1. Sign in as the admin.
    const login = await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({ email, password })
      .expect(200);
    expect(login.body.user.role).toBe('admin');
    const token = login.body.accessToken as string;
    const auth = { Authorization: `Bearer ${token}` };

    // 2. Dashboard home.
    const overview = await request(app.getHttpServer())
      .get('/api/admin/overview')
      .set(auth)
      .expect(200);
    expect(overview.body.stuck).toBeDefined();

    // 3. Find the stuck (locked) request.
    const stuckRequestId = new Types.ObjectId().toString();
    adminServiceStub.listRequests.mockResolvedValue({
      items: [
        {
          id: stuckRequestId,
          status: 'accepted',
          loadId: new Types.ObjectId().toString(),
          tripId: new Types.ObjectId().toString(),
        },
      ],
      page: 1,
      limit: 20,
      total: 1,
    });
    const requests = await request(app.getHttpServer())
      .get('/api/admin/requests?locked=true')
      .set(auth)
      .expect(200);
    expect(requests.body.items[0].id).toBe(stuckRequestId);

    // 4. Cancel it with a reason.
    const reason = 'Trip never departed; cancelling the stuck request';
    await request(app.getHttpServer())
      .post(`/api/admin/requests/${stuckRequestId}/cancel`)
      .set(auth)
      .send({ reason })
      .expect(200);
    expect(adminServiceStub.cancelRequest).toHaveBeenCalledWith(
      { id: adminId.toString(), email: 'admin@demo.test' },
      stuckRequestId,
      reason,
    );

    // 5. The audit log shows the action.
    const audit = await request(app.getHttpServer())
      .get('/api/admin/audit-log?action=REQUEST_CANCEL')
      .set(auth)
      .expect(200);
    expect(audit.body.items).toHaveLength(1);
    expect(audit.body.items[0]).toMatchObject({
      action: 'REQUEST_CANCEL',
      adminId: adminId.toString(),
      targetId: stuckRequestId,
      reason,
    });
  });

  it('disabled account: tokens die on every endpoint after disable', async () => {
    const userId = new Types.ObjectId();
    const email = 'shipper@demo.test';
    const password = 'demo user password';
    const userModel = app.get<{
      findOne: ReturnType<typeof vi.fn>;
      findById: ReturnType<typeof vi.fn>;
    }>(getModelToken(User.name));
    const userDoc = {
      _id: userId,
      email,
      passwordHash: await hashPassword(password),
      role: UserRole.SHIPPER,
      name: 'Shipper',
      phone: '+963900000009',
      isActive: true,
      ratingAvg: null,
      ratingCount: 0,
    };
    const chain = (doc: unknown) => ({
      select: vi.fn().mockReturnThis(),
      lean: vi.fn().mockReturnThis(),
      exec: vi.fn().mockResolvedValue(doc),
    });
    userModel.findOne.mockImplementation(() => chain(userDoc));
    userModel.findById.mockImplementation(() => chain(userDoc));

    // Works while active. (No authenticated call before the disable: the
    // guard's isActive cache would then serve the stale `true` for ~30 s —
    // the documented single-instance delay.)
    const login = await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({ email, password })
      .expect(200);
    const { accessToken, refreshToken } = login.body;

    // Admin disables the account.
    userDoc.isActive = false;

    await request(app.getHttpServer())
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(403)
      .expect((res) => expect(res.body.code).toBe('ACCOUNT_DISABLED'));
    await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({ email, password })
      .expect(403)
      .expect((res) => expect(res.body.code).toBe('ACCOUNT_DISABLED'));
    // The refresh token issued before the disable cannot mint new tokens.
    await request(app.getHttpServer())
      .post('/api/auth/refresh')
      .send({ refreshToken })
      .expect(403)
      .expect((res) => expect(res.body.code).toBe('ACCOUNT_DISABLED'));

    // Re-enabling restores login immediately (the isActive cache only
    // delays the guard path, not the login check on the user document).
    userDoc.isActive = true;
    await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({ email, password })
      .expect(200);
  });

  // --- Idempotency-Key (contract 1, 5.5) ---------------------------------

  const idemQuery = (value: unknown) => ({
    lean: vi.fn().mockReturnThis(),
    exec: vi.fn().mockResolvedValue(value),
  });

  function stubIdempotencyStore() {
    const model = app.get<{
      create: ReturnType<typeof vi.fn>;
      findOne: ReturnType<typeof vi.fn>;
      findById: ReturnType<typeof vi.fn>;
      findOneAndUpdate: ReturnType<typeof vi.fn>;
      deleteOne: ReturnType<typeof vi.fn>;
    }>(getModelToken(IdempotencyKey.name));
    const records = new Map<string, Record<string, any>>();
    const keyOf = (userId: unknown, key: string) => `${String(userId)}:${key}`;
    const byId = (id: unknown) =>
      [...records.values()].find((r) => r._id.equals(id)) ?? null;

    model.create.mockImplementation((doc: Record<string, any>) => {
      const k = keyOf(doc.userId, doc.key);
      if (records.has(k)) {
        const error = new Error('E11000 duplicate key') as Error & {
          code: number;
        };
        error.code = 11000;
        return Promise.reject(error);
      }
      const record = { ...doc, _id: new Types.ObjectId() };
      records.set(k, record);
      return Promise.resolve({ _id: record._id });
    });
    model.findOne.mockImplementation((filter: Record<string, any>) =>
      idemQuery(records.get(keyOf(filter.userId, filter.key)) ?? null),
    );
    model.findById.mockImplementation((id: unknown) => idemQuery(byId(id)));
    model.findOneAndUpdate.mockImplementation(
      (filter: Record<string, any>, update: { $set: object }) => {
        const record = byId(filter._id);
        if (record && record.state === 'in_progress') {
          Object.assign(record, update.$set);
        }
        return idemQuery({});
      },
    );
    model.deleteOne.mockImplementation((filter: Record<string, any>) => {
      const record = byId(filter._id);
      if (record && record.state === 'in_progress') {
        records.delete(keyOf(record.userId, record.key));
        return idemQuery({ deletedCount: 1 });
      }
      return idemQuery({ deletedCount: 0 });
    });
    return records;
  }

  /** Wires every mock POST /loads needs to succeed once. */
  function stubSuccessfulLoadCreate() {
    const loadModel = app.get<{
      create: ReturnType<typeof vi.fn>;
    }>(getModelToken(Load.name));
    const cityModel = app.get<{
      find: ReturnType<typeof vi.fn>;
    }>(getModelToken(City.name));
    const userModel = app.get<{
      find: ReturnType<typeof vi.fn>;
    }>(getModelToken(User.name));

    const pickupCityId = new Types.ObjectId();
    const dropoffCityId = new Types.ObjectId();
    const ownerId = new Types.ObjectId();
    const loadId = new Types.ObjectId();
    const doc = {
      _id: loadId,
      ownerId,
      pickupCityId,
      dropoffCityId,
      status: 'open',
      activeRequestId: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      toJSON() {
        return {
          id: loadId.toString(),
          status: 'open',
          productType: 'tomatoes',
          weightKg: 100,
          pickupCityId: pickupCityId.toString(),
          dropoffCityId: dropoffCityId.toString(),
          readyTime: new Date().toISOString(),
          notes: null,
          activeRequestId: null,
        };
      },
    };
    loadModel.create.mockResolvedValue(doc);
    cityModel.find.mockImplementation(() => ({
      exec: vi.fn().mockResolvedValue([
        { _id: pickupCityId, name: 'Latakia' },
        { _id: dropoffCityId, name: 'Homs' },
      ]),
    }));
    userModel.find.mockImplementation(() => ({
      select: vi.fn().mockReturnValue({
        exec: vi.fn().mockResolvedValue([
          {
            _id: ownerId,
            name: 'Shipper',
            ratingAvg: null,
            ratingCount: 0,
          },
        ]),
      }),
    }));
    return {
      doc,
      body: {
        productType: 'tomatoes',
        weightKg: 100,
        pickupCityId: pickupCityId.toString(),
        dropoffCityId: dropoffCityId.toString(),
        readyTime: '2026-12-01T07:00:00.000Z',
      },
      ownerId,
    };
  }

  it('rejects an out-of-range Idempotency-Key with 400', async () => {
    stubIdempotencyStore();
    const token = await createAccessToken(UserRole.SHIPPER);

    await request(app.getHttpServer())
      .post('/api/loads')
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', 'short')
      .send({ productType: 'tomatoes' })
      .expect(400);
  });

  it('replays the stored response for the same key and body', async () => {
    stubIdempotencyStore();
    const { body, ownerId } = stubSuccessfulLoadCreate();
    const token = await createAccessToken(
      UserRole.SHIPPER,
      ownerId.toString(),
    );
    const loadModel = app.get<{ create: ReturnType<typeof vi.fn> }>(
      getModelToken(Load.name),
    );

    const first = await request(app.getHttpServer())
      .post('/api/loads')
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', 'load-key-0001')
      .send(body)
      .expect(201);
    const second = await request(app.getHttpServer())
      .post('/api/loads')
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', 'load-key-0001')
      .send(body)
      .expect(201);

    expect(loadModel.create).toHaveBeenCalledTimes(1);
    expect(second.body).toEqual(first.body);
  });

  it('returns 409 IDEMPOTENCY_KEY_REUSED for the same key with a different body', async () => {
    stubIdempotencyStore();
    const { body, ownerId } = stubSuccessfulLoadCreate();
    const token = await createAccessToken(
      UserRole.SHIPPER,
      ownerId.toString(),
    );

    await request(app.getHttpServer())
      .post('/api/loads')
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', 'load-key-0002')
      .send(body)
      .expect(201);

    const response = await request(app.getHttpServer())
      .post('/api/loads')
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', 'load-key-0002')
      .send({ ...body, weightKg: 200 })
      .expect(409);

    expect(response.body.code).toBe('IDEMPOTENCY_KEY_REUSED');
  });

  it('creates exactly one load when duplicate requests race', async () => {
    stubIdempotencyStore();
    const { doc, body, ownerId } = stubSuccessfulLoadCreate();
    const token = await createAccessToken(
      UserRole.SHIPPER,
      ownerId.toString(),
    );
    const loadModel = app.get<{ create: ReturnType<typeof vi.fn> }>(
      getModelToken(Load.name),
    );
    // Hold the first handler open so the retry arrives while the key is
    // still 'in_progress' — the same situation a 408 retry produces.
    let releaseCreate!: (value: unknown) => void;
    const gate = new Promise<unknown>((resolve) => {
      releaseCreate = resolve;
    });
    loadModel.create.mockReturnValue(gate);

    // supertest Tests are lazy: .then() is what actually sends them.
    const firstPromise = request(app.getHttpServer())
      .post('/api/loads')
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', 'load-key-0003')
      .send(body)
      .then((r) => r);
    await vi.waitFor(() => expect(loadModel.create).toHaveBeenCalled());

    const secondPromise = request(app.getHttpServer())
      .post('/api/loads')
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', 'load-key-0003')
      .send(body)
      .then((r) => r);

    releaseCreate(doc);
    const responses = await Promise.all([firstPromise, secondPromise]);
    expect(responses[0]!.status).toBe(201);
    expect(responses[1]!.status).toBe(201);
    expect(responses[1]!.body).toEqual(responses[0]!.body);
    expect(loadModel.create).toHaveBeenCalledTimes(1);
  });

  it('releases the key when the handler fails so a retry can run', async () => {
    const records = stubIdempotencyStore();
    const { body, ownerId } = stubSuccessfulLoadCreate();
    const token = await createAccessToken(
      UserRole.SHIPPER,
      ownerId.toString(),
    );
    const loadModel = app.get<{ create: ReturnType<typeof vi.fn> }>(
      getModelToken(Load.name),
    );
    loadModel.create.mockRejectedValueOnce(new Error('mongo exploded'));
    const idemModel = app.get<{
      deleteOne: ReturnType<typeof vi.fn>;
    }>(getModelToken(IdempotencyKey.name));

    await request(app.getHttpServer())
      .post('/api/loads')
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', 'load-key-0004')
      .send(body)
      .expect(500);

    expect(idemModel.deleteOne).toHaveBeenCalledWith({
      _id: expect.any(Types.ObjectId),
      state: 'in_progress',
    });
    expect(records.size).toBe(0);

    // A retry with the same key runs the handler again instead of replaying.
    const retry = await request(app.getHttpServer())
      .post('/api/loads')
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', 'load-key-0004')
      .send(body)
      .expect(201);
    expect(retry.body.id).toBeTruthy();
  });

  afterEach(async () => {
    await app.close();
    vi.unstubAllEnvs();
  });

  function mutationRequest(method: string, path: string) {
    const agent = request(app.getHttpServer());
    if (method === 'patch') {
      return agent.patch(path);
    }
    if (method === 'post') {
      return agent.post(path);
    }
    return agent.delete(path);
  }

  async function createAccessToken(
    role: UserRole,
    sub = new Types.ObjectId().toString(),
  ): Promise<string> {
    return app.get(JwtService).signAsync(
      {
        sub,
        email: 'admin@localhost',
        role,
        tokenType: 'access',
      },
      {
        expiresIn: 900,
        issuer: 'nest-setup',
        audience: 'nest-setup-api',
        algorithm: 'HS256',
      },
    );
  }
});

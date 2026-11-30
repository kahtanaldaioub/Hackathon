# HANDOFF

Where the project stands and what is left. **Read this first** if you are
picking up the work (teammate or AI agent), and **update it** whenever you
finish or start something. Keep it short and current; history lives in git.

_Last updated: 2026-11-30 · contract v0.3 fully implemented (admin module, disabled accounts, idempotency, seed stuck cases)_

---

## The project in one paragraph

Hackathon MVP: a platform that matches agricultural loads with trucks that are
already travelling between Syrian cities, filling empty space along the route
and on the way back, so the cost per kg drops. One corridor:
Latakia → Jableh → Baniyas → Tartus → Homs → Damascus
(اللاذقية ← جبلة ← بانياس ← طرطوس ← حمص ← دمشق). Two user roles: `shipper` (farmer/trader)
and `driver`. Backend: NestJS 12 (ESM) + MongoDB (Mongoose).

## Source of truth

- **[docs/API_CONTRACT.md](docs/API_CONTRACT.md)**: every endpoint, request/response shape, error code and business rule. Change the contract first (in a PR) before changing behavior.
  - This is the **only** copy of the contract. Never copy it to another file, folder, wiki or chat; link to it instead.
  - The version on `main` is the one that counts. Contract changes go in their own small PR to `main`, never mixed into a feature branch.
- **[AGENTS.md](AGENTS.md)**: NestJS conventions for this repo (ESM, `.js` imports, Vitest).
- **[README.md](README.md)** (Arabic): how the backend works, security layers, race conditions, edge cases, and answers to likely judge questions. Update it when behavior changes.

## Team split (no one edits the other's folders)

| Who | Area | Folders | Branch |
| --- | --- | --- | --- |
| **Muhyar** | Driver side | `src/auth`, `src/trucks`, `src/trips`, `src/ratings`, `src/stats`, `src/seed` | `feat/driver-side` |
| **Qahtan** | Shipper side | `src/loads`, `src/requests` | `feat/shipper-side` |

**Shared files**: changed only by agreement, in their own small PR:
`src/database/**`, `src/common/**`, `src/users/schemas/**`, `src/app.module.ts`, `docs/API_CONTRACT.md`.

Rules:

1. Never import the other person's service. Read shared data through the Mongoose models (`@InjectModel(Trip.name)` etc.); every model is global via `ModelsModule`.
2. Test against the seed data (`npm run seed`), not against the other person's unfinished endpoints.
3. Small PRs into `main`; pull `main` into your branch daily.
4. Price, capacity and matching are computed **only** on the server, using `src/common/capacity.ts`.

---

## Status

### Done (merged into `main`)

- [x] API contract (`docs/API_CONTRACT.md`, v0.2, coastal corridor), incl. auto-reject of stale requests, `408` and Swagger (PR #8)
- [x] JWT auth, admin seed, user CRUD, health check, `GET /auth/me`
- [x] **Phase 0, foundation**: roles `admin | shipper | driver`, all shared schemas in `src/database/schemas/`, global `ModelsModule`, `toJsonPlugin`, `src/common/errors.ts`, `src/common/capacity.ts`, `GET /api/cities` (corridor in `src/cities/corridor.ts`, synced on every start), `npm run seed`
- [x] **Qahtan, shipper side**: loads (`POST /loads`, `GET /loads/mine`, `GET /loads/:id`), matching (`GET /loads/:id/matches`), accept/reject (`PATCH /requests/:id`), cancel, deliver with code + attempt limit, privacy in request responses
- [x] **Requests endpoints** (PR #7): `POST /requests` (server picks the stops, re-checks matching and capacity under the trip lock, one transaction), `GET /requests/:id`, `GET /requests/mine`, `GET /requests/incoming`, `myRating` filled from the ratings collection
- [x] **Muhyar, driver side** (PR #6): trucks, trips (stop and return-trip rules in `src/trips/trip-rules.ts`, cancel rejects pending requests), ratings (`POST /requests/:id/rating`), `GET /stats/corridor`, seed with delivered history (≈128 vs 250 SYP/kg, ≈52% occupancy)
- [x] **Security** (PR #6): CORS from `CORS_ORIGINS`, Helmet, rate limits (100/min per IP; login and register 5/min; refresh 20/min), `TRUST_PROXY`, seed refuses `NODE_ENV=production` unless `ALLOW_SEED=true`. Shared HTTP setup in `src/app.setup.ts`, used by `main.ts` and the e2e tests
- [x] **API extras** (PR #9)
  - `StaleRequestsJob` (`src/requests/stale-requests.job.ts`, every 5 min): rejects `pending` requests whose trip is no longer `scheduled` or past `departureTime`, and puts their loads back to `open`. One guarded transaction per request
  - Swagger UI at `/api/docs`, OpenAPI JSON at `/api/docs-json`; DTO schemas come from the `@nestjs/swagger` plugin in `nest-cli.json`
  - Global `LoggingInterceptor` (method, path, status, duration, user id; never bodies) and `TimeoutInterceptor` (`408 REQUEST_TIMEOUT` after `REQUEST_TIMEOUT_MS`, default 10 s), registered in `CommonModule`
  - `GET /cities` cached in memory for one hour
  - `@CurrentUser()` (`src/auth/current-user.decorator.ts`) replaces `@Req()` in every controller
- [x] **Fix** (PR #10): accepting a request needs the trip to be `scheduled` with its departure still ahead (checked in the trip lock), otherwise `409 INVALID_STATUS_TRANSITION`. Rejecting stays allowed
- [x] **Contract v0.3 backend** (uncommitted work, all tasks done):
  - Disabled accounts: `User.isActive`, `403 ACCOUNT_DISABLED` on login/refresh/every authed route; `AccountStatusService` = 30 s in-memory cache + `invalidate(userId)` for the admin path
  - `POST /loads/:id/cancel` (`LoadsService.cancelLoad`, admin-reusable)
  - Extended `POST /requests/:id/cancel` (`RequestsService.cancelRequest` with actor shipper/driver/admin, `cancelledBy`/`cancelledAt`, delivery code cleared)
  - `TripsService.closeTrip` (driver + admin variants, `forceCancelUndelivered`, `TRIP_HAS_UNDELIVERED_REQUESTS`)
  - `src/admin` module: all §5.11 read endpoints (paginated, `q`/filters, admin privacy = both phones, `deliveryCode` always null), overview with `stuck` block + `stats`, all mutations with `reason` + `AuditLog` in the same transaction, `GET /admin/audit-log`
  - `Idempotency-Key` on `POST /loads` + `POST /requests`: `src/common/idempotency/` (`@Idempotent()` decorator, reservation pattern on the `IdempotencyKey` collection, 24 h TTL, `IDEMPOTENCY_KEY_REUSED`, poll-then-replay for in-progress)
  - Seed: stuck cases for the admin demo (in-progress trip >24 h with accepted+locked request, duplicate open load, old open load, extra deletable rating, disabled `shipper3@demo.test`), `ensureAdmin()` for `DEFAULT_ADMIN_EMAIL`
- [x] Lint, `tsc`, build, unit tests (188) and e2e tests (31) pass

### Still open

- [ ] Commit/PR the v0.3 work (team rule: no commits without the team lead's approval)
- [ ] Re-run `npm run seed` against the real DB and eyeball `/admin/overview` stuck numbers + `/stats/corridor` (~128 vs 250, ~52%)

**Together, at the end**

- [ ] Deploy the backend, set `CORS_ORIGINS` and `TRUST_PROXY`, point the frontend's `VITE_API_URL` at it. Open `/api/docs` on the deployed URL once to confirm Swagger loads
- [ ] Run the full demo scenario end to end against the real database
- [ ] Rehearse the pitch twice with a timer

---

## How to run

```powershell
npm install
npm run start:dev
```

`.env` needs: `MONGODB_URI`, `JWT_SECRET` (32+ chars), `DEFAULT_ADMIN_PASSWORD`,
and for the seed `DEMO_USER_PASSWORD` (12+ chars). Never commit `.env`.

Optional: `CORS_ORIGINS` (comma-separated frontend URLs), `TRUST_PROXY=true`
(behind a proxy), `BASELINE_COST_PER_KG` (field baseline for the stats),
`ALLOW_SEED=true` (only to seed a production database on purpose),
`REQUEST_TIMEOUT_MS` (default 10000, at least 1000), `SWAGGER_ENABLED=false`
(hides `/api/docs`).

API docs while the app runs: `http://localhost:3000/api/docs` (click
**Authorize** and paste an `accessToken` from `POST /api/auth/login`).

```powershell
npm run seed
```

**Warning:** the seed deletes all trucks, trips, loads, requests and ratings
and the demo users before inserting. Demo logins: `driver1@demo.test`,
`driver2@demo.test`, `shipper1@demo.test`, `shipper2@demo.test`, all with
`DEMO_USER_PASSWORD`. Start the app once before seeding (it creates the cities).

```powershell
npm test
```

```powershell
npm run test:e2e
```

```powershell
npm run lint
```

## Gotchas

- **Old users break:** accounts created before phase 0 have role `user` and no `name`/`phone`. Their tokens are rejected (`401`). Delete them or re-register. The admin account still works.
- **Enum fields need `type: String`** in `@Prop`, otherwise Vitest's transform breaks the schema (`'open' is not a valid type`).
- The request model is `TransportRequest` (not `Request`) to avoid clashing with Express's `Request`.
- `forbidNonWhitelisted` is on: sending a field that isn't in the DTO returns `400`.
- MongoDB Atlas only accepts whitelisted IPs. If the app can't connect, add your IP in Atlas → Network Access.
- Do not commit or push without the team lead's (Muhyar's) approval.
- `AuthModule` is global: feature modules use `JwtAuthGuard`/`RolesGuard` without importing it.
- Rate limits are in memory per server instance and reset on restart. Hitting `/auth/login` more than 5 times a minute (e.g. while testing in Thunder Client) returns `429`; wait a minute.
- A new browser frontend URL (another Vercel preview, another port) must be added to `CORS_ORIGINS`, or the browser blocks its calls.
- **The stale-request job runs in every app instance**, including `npm run start:dev` on your machine. Pointed at the shared Atlas database, your local app also rejects other people's stale pending requests. That is the intended behavior, but don't be surprised by it while testing.
- A `pending` request on a trip that has left can only be **rejected** (by the driver, or by the job within 5 minutes); accepting it returns `409`.
- Swagger's DTO schemas come from the build plugin, so they appear with `npm run start:dev` / `nest build`, not in Vitest.
- **`isActive` cache:** the JWT carries no `isActive`; `JwtAuthGuard` asks `AccountStatusService` (30 s in-memory cache). A disabled user keeps access for up to ~30 s unless `AdminService.setUserActive` calls `invalidate(userId)` — it does. Cache is per-instance: multi-instance deploys would need shared invalidation or a DB read per request.
- **Idempotency:** `Idempotency-Key` reservations live in `idempotencykeys` (unique `userId+key`, TTL 24 h). A retry arriving while the first handler still runs (the 408 case) polls up to ~9 s, then replays the stored response or returns `408 REQUEST_TIMEOUT`. The hash is over key-sorted JSON, so key order doesn't matter. `DELETE`-style admin routes are NOT idempotent-covered (contract only names the two POSTs).
- **Admin mutations** all go through `transact()` in `AdminService`: work + `AuditService.record` in one Mongo transaction — no action without its audit entry. `AdminService` needs a non-undefined return from the work callback.
- **Seed stuck cases** reuse real timestamps: the locked delivery's `deliveryAttemptsWindowStart` is seed time, so `lockedDeliveries` only shows for ~15 min after seeding (re-run `npm run seed` before the demo). The in-progress trip is sized to keep corridor occupancy ≈52%.

## Not verified yet

- None of the backend work has been run against the real Atlas database yet (connection blocked from the machine it was built on). Run `npm run start:dev`, then `npm run seed`, then `GET /api/stats/corridor` with a demo login to confirm.
- Swagger UI has only been checked by the e2e test (HTML and JSON are served), not opened in a browser with Helmet's security headers. Open `/api/docs` once.
- The stale-request job has unit tests only; it has not fired against a real database.

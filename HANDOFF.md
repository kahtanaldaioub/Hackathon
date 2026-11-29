# HANDOFF

Where the project stands and what is left. **Read this first** if you are
picking up the work (teammate or AI agent), and **update it** whenever you
finish or start something. Keep it short and current; history lives in git.

_Last updated: 2026-11-29 · by Claude (with Muhyar) · request endpoints done on `fix/requests-endpoints`_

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

- [x] API contract (`docs/API_CONTRACT.md`, v0.2, coastal corridor)
- [x] JWT auth, admin seed, user CRUD, health check
- [x] **Phase 0, foundation**: roles `admin | shipper | driver`, all shared schemas in `src/database/schemas/`, global `ModelsModule`, `toJsonPlugin`, `src/common/errors.ts`, `src/common/capacity.ts`, `GET /api/cities` (corridor in `src/cities/corridor.ts`, synced on every start), `npm run seed`
- [x] **Qahtan**: loads (`POST /loads`, `GET /loads/mine`, `GET /loads/:id`), matching (`GET /loads/:id/matches`), accept/reject (`PATCH /requests/:id`), cancel, deliver with code + attempt limit, privacy in request responses

### Done on `feat/driver-side` (Muhyar, not pushed yet)

- [x] **Security**
  - CORS: only `CORS_ORIGINS` (default: `https://b4f-hackathon-frontend.vercel.app`, `http://localhost:5173`)
  - Helmet security headers
  - Rate limiting (`@nestjs/throttler`): 100 req/min per IP; login and register 5/min; refresh 20/min
  - `TRUST_PROXY=true` when deployed behind a proxy, so limits see real client IPs
  - The seed refuses to run when `NODE_ENV=production` (unless `ALLOW_SEED=true`)
  - Shared HTTP setup in `src/app.setup.ts`, used by `main.ts` and the e2e tests
- [x] **Bug fix:** the app did not boot on `main` (`LoadsModule`/`RequestsModule` use `JwtAuthGuard` without importing `AuthModule`). `AuthModule` is now `@Global()`, so no edit to Qahtan's folders was needed.
- [x] `GET /auth/me`
- [x] Trucks: `POST /trucks`, `GET /trucks/mine`
- [x] Trips: `POST /trips` (stop rules + return-trip rules in `src/trips/trip-rules.ts`), `GET /trips/mine`, `GET /trips/:id` (owner driver or any shipper, with `segments`), `PATCH /trips/:id/status` (cancel rejects pending requests and reopens their loads, refused while a request is accepted)
- [x] Ratings: `POST /requests/:id/rating` (own module, route under `/requests`), recomputes the rated user's `ratingAvg`/`ratingCount`
- [x] Stats: `GET /stats/corridor` (pure calculation in `src/stats/corridor-stats.ts`; `BASELINE_COST_PER_KG`, default 250)
- [x] Seed: 3 completed trips from two days ago (incl. a loaded return trip), 6 delivered requests, 5 ratings → stats show about 128 SYP/kg vs 250 (≈49% saving) and ≈52% occupancy
- [x] Lint, build, unit tests (52) and e2e tests (10) pass

### Done on `fix/requests-endpoints` (by Muhyar for Qahtan, not pushed yet)

- [x] `POST /requests`: server picks the stops from the load cities, re-checks matching and capacity (same trip lock as accept), stores the price, sets `load.activeRequestId`, all in one transaction
- [x] `GET /requests/:id` (shipper or driver on it), `GET /requests/mine` (shipper, `?status=`), `GET /requests/incoming` (driver, `?status=&tripId=`)
- [x] `myRating` in request responses is now filled from the ratings collection
- [x] Spec type errors fixed (`as unknown as ...`); `tsc` on the whole project is clean
- [x] Unit tests (59) and e2e tests (10) pass

### Still open

**Together, at the end**

- [ ] Deploy the backend, set `CORS_ORIGINS` and `TRUST_PROXY`, point the frontend's `VITE_API_URL` at it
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
`ALLOW_SEED=true` (only to seed a production database on purpose).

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

## Not verified yet

- The driver-side work and the seed history have not been run against the real Atlas database (connection blocked from the machine they were built on). Run `npm run start:dev`, then `npm run seed`, then `GET /api/stats/corridor` with a demo login to confirm.

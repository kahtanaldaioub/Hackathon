# HANDOFF

Where the project stands and what is left. **Read this first** if you are
picking up the work (teammate or AI agent), and **update it** whenever you
finish or start something. Keep it short and current; history lives in git.

_Last updated: 2026-11-29 · by Claude (with Muhyar) · corridor changed to the coast route_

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

### Done

- [x] API contract written (`docs/API_CONTRACT.md`), committed and pushed on branch `docs/api-contract` (not merged into `main` yet). `feat/foundation` is branched from it, so it includes the contract.
- [x] Corridor changed to Latakia → Jableh → Baniyas → Tartus → Homs → Damascus, on `feat/foundation` (contract bumped to v0.2). The pushed `docs/api-contract` branch still has the old route.
- [x] JWT auth, admin seed, user CRUD, health check (before the hackathon split)
- [x] **Phase 0, foundation** (branch `feat/foundation`, **not committed yet**):
  - Roles are now `admin | shipper | driver` (`user` removed). `User` has `name`, `phone` (E.164, required except for admin), `ratingAvg`, `ratingCount`.
  - `POST /auth/register` takes `name`, `phone`, `role` (`shipper`/`driver` only); token response `user` includes `name`, `phone`. Duplicate email → `409 EMAIL_TAKEN`.
  - All shared schemas in `src/database/schemas/`: `City`, `Truck`, `Trip` (embedded `stops`), `Load`, `TransportRequest` (collection `requests`), `Rating`. Enums in `src/database/enums.ts`.
  - `ModelsModule` (global) registers every model.
  - `toJsonPlugin`: `_id → id`, drops `__v` and `passwordHash`, on every schema.
  - `src/common/errors.ts`: `ErrorCode` list + `businessError(status, code, message)` matching the contract's error shape.
  - `src/common/capacity.ts`: `computeSegments()` and `remainingCapacityBetween()`, with tests.
  - `src/common/delivery-code.ts`: `generateDeliveryCode()`.
  - `GET /api/cities` (public). The corridor lives in `src/cities/corridor.ts`; on every app start the DB is synced to it (old cities deleted, current ones upserted). To change the route, edit that file only, then update the seed and the contract examples.
  - Empty modules, already registered in `AppModule`: `trucks`, `trips`, `ratings`, `stats`, `loads`, `requests`.
  - `npm run seed`: demo data (4 users, 2 trucks, 3 trips incl. a return trip, 3 loads, 1 accepted request):
    - Trip A (driver1, 1500 kg): the full corridor Latakia → Damascus, 150 SYP/kg
    - Trip B (driver2, 3000 kg refrigerated): Tartus → Homs → Damascus, 130 SYP/kg
    - Trip C: return of trip A, Damascus → Latakia, 120 SYP/kg
    - Open load: tomatoes 800 kg Tartus → Homs (matches A and B)
    - Open load: potatoes 1200 kg Homs → Jableh (matches only the return trip C)
    - Accepted request: citrus 500 kg Baniyas → Homs on trip A
  - Lint, build, unit tests (23) and e2e tests (6) pass.

### In progress

- Nothing. Phase 0 is waiting for review and a commit.

### Next (phase 1, in parallel)

**Muhyar (`feat/driver-side`)**

- [ ] `GET /auth/me` (contract 5.1)
- [ ] Trucks: `POST /trucks`, `GET /trucks/mine` (5.3)
- [ ] Trips: `POST /trips` (incl. `returnOfTripId` validation), `GET /trips/mine`, `GET /trips/:id` (with `segments` from `computeSegments`), `PATCH /trips/:id/status` (5.4)
- [ ] Ratings: `POST /requests/:id/rating`, update `User.ratingAvg/ratingCount` (5.7)
- [ ] Stats: `GET /stats/corridor`, `BASELINE_COST_PER_KG` in config (5.8)
- [ ] Seed: add delivered requests and ratings so stats show real numbers

**Qahtan (`feat/shipper-side`)**

- [x] Loads: `POST /loads`, `GET /loads/mine`, `GET /loads/:id` (5.5)
- [x] Matching: `GET /loads/:id/matches` (rules in contract 3.2)
- [ ] Requests: `POST /requests`, `GET /requests/mine`, `GET /requests/incoming`, `GET /requests/:id` (5.6)
- [ ] Accept/reject `PATCH /requests/:id` (re-check capacity atomically), `POST /requests/:id/cancel`
- [ ] Deliver `POST /requests/:id/deliver` (5 wrong codes / 15 min → 429)
- [ ] Privacy rules for phone and delivery code (contract 3.4)

**Together, at the end**

- [ ] Merge both branches, run the full demo scenario end to end
- [ ] Rehearse the pitch twice with a timer

---

## How to run

```powershell
npm install
npm run start:dev
```

`.env` needs: `MONGODB_URI`, `JWT_SECRET` (32+ chars), `DEFAULT_ADMIN_PASSWORD`,
and for the seed `DEMO_USER_PASSWORD` (12+ chars). Never commit `.env`.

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

## Not verified yet

- Phase 0 has not been run against the real Atlas database (connection blocked from the machine it was built on). Run `npm run start:dev`, `GET /api/cities`, then `npm run seed` once to confirm.

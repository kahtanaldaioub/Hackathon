# Frontend Work Split: Hasan & Mahdi

Give your AI agent the **Shared context** plus your own section.

---

## Shared context (both)

**Project:** Hackathon MVP. A platform that matches agricultural loads with trucks already travelling along one corridor in Syria, filling empty space on the way and on the way back, so the cost per kg drops.

- **Corridor:** Latakia → Jableh → Baniyas → Tartus → Homs → Damascus (اللاذقية ← جبلة ← بانياس ← طرطوس ← حمص ← دمشق).
- **Two user roles:** `shipper` (farmer/trader with a load) and `driver` (truck driver publishing trips).

**Repo:** `b4f-hackathon-frontend`. Vite 8, React 19, TypeScript, Tailwind 4, React Router 7, axios, Cairo font. Arabic UI, RTL.

**API contract (source of truth):** `docs/API_CONTRACT.md` in the backend repo:
https://github.com/kahtanaldaioub/Hackathon/blob/main/docs/API_CONTRACT.md
(until it is merged to `main`, it's on the `feat/foundation` branch).

- Read it before writing any service or type.
- If something in the UI needs a change in the contract, ask the backend team. Never invent fields.

### Rules for both

1. **Only edit your own folders** (listed in your section). Shared files change only by agreement, in their own small PR.
2. **Never compute price, capacity or matching in the UI.** Display what the API returns (`totalPrice`, `remainingCapacityKg`, `segments`).
3. **Colors:** use only the tokens in `src/index.css` (`bg-primary`, `text-foreground`, etc.). No hard-coded hex values.
   - Do not edit `index.css`. The team is still choosing between the dark brand theme on `main` and the light theme on `chore/deploy-config`.
4. **RTL:** use logical Tailwind utilities (`ms-*`, `me-*`, `ps-*`, `pe-*`, `start-*`, `end-*`), never `ml-*` or `mr-*`.
5. **API calls:** go through the shared axios instance in `src/services/http.ts`.
   - Base URL is `${VITE_API_URL}/api`.
   - Send `Authorization: Bearer <accessToken>`.
6. **Mock mode** (`VITE_USE_MOCK=true`): every service you write must have a mock version that returns the example JSON from the contract, with ~600 ms of fake latency. The backend is still being built, so the UI must work fully on mocks.
7. **Errors:** business errors include a `code` (e.g. `CAPACITY_EXCEEDED`). Show an Arabic message per `code`. Validation errors (`400`) have `message` as an array.
8. **Loading states:** use one of the existing truck loader components. The team will keep one of `truck-loader` and `truck-loader2`.
9. **Git:** work on your own branch, send small PRs to `main`, and pull `main` daily. Do not commit or push unless the developer asks.

### Screens (MVP)

1 Home/role · 2 Add load · 3 Match results · 4 Request details · 5 Add trip · 6 Incoming requests · 7 My requests

---

## Hasan: Foundation + Shipper side

**Branch:** `feat/fe-shipper` (phase 0 on `feat/fe-foundation`).

**Owns:** `src/app/`, `src/layouts/`, `src/components/` (shared UI), `src/lib/`, `src/types/`, `src/services/http.ts`, `src/services/authService.ts`, `src/services/shipper/`, `src/features/auth/`, `src/features/home/`, `src/features/shipper/`.

### Phase 0 (first; merge to `main` before Mahdi needs the shared pieces)

1. **Types** in `src/types/`: write every shape from contract sections 2 and 4:
   - enums: `UserRole`, `TruckType`, `TripStatus`, `LoadStatus`, `RequestStatus`;
   - shapes: `UserSummary`, `City`, `Stop`, `Segment`, `Truck`, `Trip`, `Load`, `Request`, `Match`, `ApiError` (with `code`).
   - After this, `src/types/` is shared: changes only by agreement.
2. **Auth update to match the contract:**
   - Roles become `shipper | driver` (remove the `admin`/`user` placeholders).
   - Register form adds `phone` (E.164, e.g. `+963912345678`) and a role choice (shipper/driver).
   - Handle the token response shape from contract 5.1 (`accessToken`, `refreshToken`, `user` with `name` and `phone`).
   - On `401`, call `POST /auth/refresh` once and retry; if that fails, log out.
   - Update the mock auth service and demo accounts to the new roles.
3. **`http.ts`:** base URL `${VITE_API_URL}/api`. Add an error helper that returns `{ code, message }`.
4. **Routing skeleton:**
   - `src/features/shipper/routes.tsx` exports `shipperRoutes` (Hasan's).
   - `src/features/driver/routes.tsx` exports `driverRoutes`, starting with placeholder pages (Mahdi's from then on).
   - `router.tsx` imports both, guarded by role. After this, nobody needs to edit `router.tsx` again.
5. **Navigation by role:** `navItems` shows shipper links to shippers and driver links to drivers.
6. **Shared components:** used by both sides, so build them now:
   - `RouteLine`: the 6 corridor cities as nodes on a line, highlighting given stops.
   - `SegmentBar`: one block per segment, filled by `remainingKg / capacityKg`; the brand green means available space.
   - `StatusBadge`: one color per request/load/trip status.
   - `PriceTag`: formats SYP.
   - `EmptyState`.
7. **Home (screen 1):** `/` redirects signed-in users by role (shipper → my loads, driver → my trips). Guests see a landing with two big role cards that lead to register.
8. **README:** link to the backend repo and the contract, and remove the "assumed contract" section.

### Phase 1: Shipper screens (`src/features/shipper/`)

| Screen | Route | Endpoints | Notes |
| --- | --- | --- | --- |
| 2 Add load | `/shipper/loads/new` | `GET /cities`, `POST /loads` | Product type, weight (kg), pickup city, dropoff city, ready time, notes. Pickup ≠ dropoff. On success, go to matches. |
| My loads | `/shipper/loads` | `GET /loads/mine` | List with `StatusBadge`. Open loads link to matches. |
| 3 Match results | `/shipper/loads/:id/matches` | `GET /loads/:id/matches` | One card per match: driver name + rating, pickup/dropoff times, `remainingCapacityKg`, `totalPrice`, return-trip badge (`isReturnTrip`), `SegmentBar`. "Request" button → `POST /requests`. Handle `LOAD_NOT_OPEN`, `CAPACITY_EXCEEDED`, `LOAD_HAS_ACTIVE_REQUEST`. |
| 4 Request details | `/shipper/requests/:id` | `GET /requests/:id`, `POST /requests/:id/cancel` | Price breakdown (`pricePerKg × weightKg = totalPrice`) and status. When `accepted`: a WhatsApp button (`https://wa.me/<driver.phone without +>`) and the **delivery code** shown large, with a "give this code to the receiver" hint. Cancel only while `pending`. |
| 7 My requests | `/shipper/requests` | `GET /requests/mine` | List with status filter. Each row links to request details. |

**Privacy:** the driver's phone and the delivery code are `null` until the request is accepted. Show the WhatsApp button only when the phone is not `null`.

**Done when:** a shipper can sign up, add a load, see matches, send a request, and see the code and WhatsApp button after it's accepted, all in mock mode.

---

## Mahdi: Driver side + Stats

**Branch:** `feat/fe-driver`.

**Owns:** `src/features/driver/` (including `routes.tsx` after Hasan creates it), `src/services/driver/`, `src/features/stats/`.

**Uses but does not edit:** `src/types/`, `src/components/` (`RouteLine`, `SegmentBar`, `StatusBadge`, `PriceTag`), `src/services/http.ts`. If you need a change there, ask Hasan. While waiting for phase 0, build your pages with local placeholder components and swap them in later.

### Driver screens (`src/features/driver/`)

| Screen | Route | Endpoints | Notes |
| --- | --- | --- | --- |
| My trucks | `/driver/trucks` | `GET /trucks/mine`, `POST /trucks` | Add a truck: type (open/covered/refrigerated), capacity kg (100–40000), plate number. A trip needs a truck, so if there are none, prompt to add one. |
| 5 Add trip | `/driver/trips/new` | `GET /cities`, `GET /trucks/mine`, `POST /trips` | Pick a truck and a price per kg. Build an **ordered list of stops** from the corridor cities, each with an expected time. 2 or more stops, no city twice, times increasing, first time in the future. Show a live `RouteLine` preview. Optional "this is the return of trip X" (`returnOfTripId`). Handle `INVALID_RETURN_TRIP`, `TRUCK_NOT_YOURS`. |
| My trips | `/driver/trips` | `GET /trips/mine` | List by departure time with status filter. A "create return trip" shortcut opens Add trip pre-filled with the reversed stops and `returnOfTripId`. |
| Trip details | `/driver/trips/:id` | `GET /trips/:id`, `PATCH /trips/:id/status` | `RouteLine` + `SegmentBar` (used/remaining per segment). Status buttons: start (`in_progress`), complete, cancel (only allowed moves; handle `TRIP_HAS_ACCEPTED_REQUESTS`). |
| 6 Incoming requests | `/driver/requests` | `GET /requests/incoming`, `PATCH /requests/:id` | Filter by status (default `pending`) and trip. Each card: shipper name, product, weight, pickup → dropoff, `totalPrice`. Accept / Reject buttons. Handle `CAPACITY_EXCEEDED`. After accept, show the shipper's WhatsApp button. |
| Delivery | `/driver/requests/:id/deliver` (or a modal) | `POST /requests/:id/deliver` | 6-digit code input. Handle `INVALID_DELIVERY_CODE` and `429` (too many attempts, wait 15 minutes). Success → `delivered`. |

**Privacy:** the driver **never** sees the delivery code; the receiver gives it at drop-off. The shipper's phone is `null` until the request is accepted.

### Stats (`src/features/stats/`, after the driver screens)

| Screen | Route | Endpoint | Notes |
| --- | --- | --- | --- |
| Corridor impact | `/stats` | `GET /stats/corridor` | Big number tiles: cost per kg (baseline vs platform), `savingsPercent`, `avgOccupancyPercent`, delivered kg, return trips with load. This screen goes in the pitch, so make it presentation-ready. |

**Done when:** a driver can add a truck, publish a trip (and a return trip), see its segments fill up, accept or reject requests, and close a delivery with the code, all in mock mode.

---

## Together, at the end

1. The backend enables CORS for the frontend's URL.
2. Switch to `VITE_USE_MOCK=false` against the real backend.
3. Run the full demo: shipper adds a load → requests a trip → driver accepts → shipper sees the code → driver delivers with the code.

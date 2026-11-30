# API Contract: Route-Matching Freight Platform (MVP)

The contract between the frontend and the NestJS + MongoDB backend. Both sides
build against this file. Anything not written here is not part of the MVP;
change this file first (in a PR the team sees) before changing behavior.

- **Version:** 0.3 (MVP, one corridor + admin dashboard)
- **Corridor:** اللاذقية Latakia → جبلة Jableh → بانياس Baniyas → طرطوس Tartus → حمص Homs → دمشق Damascus
- **Base URL:** `http://localhost:3000/api` (the app already uses the `/api` prefix)
- **Format:** JSON in, JSON out, `Content-Type: application/json`

---

## 1. Conventions

| Topic | Rule |
| --- | --- |
| Field names | `camelCase` |
| IDs | MongoDB ObjectId as a 24-char hex **string**, always exposed as `id` (never `_id`, never `__v`) |
| Dates | ISO 8601 UTC strings, e.g. `2026-12-01T06:00:00.000Z` |
| Weight | Kilograms, integer, field names end in `Kg` |
| Money | Syrian pounds (SYP), integer, no decimals |
| Phone | E.164 with `+`, e.g. `+963912345678`. The frontend builds the WhatsApp link as `https://wa.me/963912345678` (digits only) |
| Lists | Plain JSON arrays (no pagination in the MVP) |
| Empty results | `200` with `[]`, never `404` |
| Timestamps | Every document has `createdAt` and `updatedAt` |
| Idempotency | `POST /loads` and `POST /requests` accept an optional `Idempotency-Key` header (8–64 chars). Same user + same key within 24 h replays the original response; same key + different body → `409 IDEMPOTENCY_KEY_REUSED`. Details in 5.5 and 5.6 |
| Pagination | Lists have no pagination, **except** admin endpoints (5.11): `page` (default 1) and `limit` (default 20, max 100), answered as `{ "items": [], "page": 1, "limit": 20, "total": 0 }` |

### 1.1 Authentication

Uses the JWT auth that already exists in `src/auth`.

- Every endpoint except `POST /auth/register`, `POST /auth/login`, `POST /auth/refresh`, `GET /cities`, `GET /health` and the API docs (`GET /docs`) needs:
  `Authorization: Bearer <accessToken>`
- The access token carries `sub` (user id) and `role`. The backend reads the
  current user from the token, so **no endpoint takes the current user's id**
  in the URL or body. That is why routes say `/mine` instead of `?ownerId=`.
- A disabled account (`User.isActive === false`, set by an admin) gets
  `403` with `code: "ACCOUNT_DISABLED"` on `POST /auth/login`,
  `POST /auth/refresh` and every authenticated call.

### 1.2 Roles

| Role | Who | Notes |
| --- | --- | --- |
| `shipper` | Farmer or trader who owns a load | |
| `driver` | Truck driver who publishes trips | |
| `admin` | Seeded admin | Admin dashboard (section 5.11): oversight plus guarded overrides. Keeps access to `/users`. Admin can never force a request to `delivered` or `accepted` |

Each endpoint below lists the role allowed to call it. A wrong role gets `403`.

### 1.3 Errors

Same shape the existing `HttpExceptionFilter` already produces, plus a
machine-readable `code` for business errors:

```json
{
  "statusCode": 409,
  "error": "Conflict",
  "code": "CAPACITY_EXCEEDED",
  "message": "Only 300 kg left between Tartus and Homs",
  "timestamp": "2026-12-01T06:00:00.000Z",
  "path": "/api/requests"
}
```

- The frontend switches on `code`; `message` is for logs and debugging.
- Validation errors (`400`) keep Nest's default: `message` is an **array** of
  strings and there is no `code`.

| Status | When |
| --- | --- |
| `400` | Body or query failed validation |
| `401` | Missing, invalid or expired access token |
| `403` | Wrong role, the resource belongs to someone else, or the account is disabled (`code: "ACCOUNT_DISABLED"`) |
| `404` | Resource does not exist |
| `408` | The server took longer than 10 s to answer (`code: "REQUEST_TIMEOUT"`). Safe to retry a read; for a write, reload the resource first |
| `409` | Valid request, but the current state does not allow it (see codes per endpoint) |
| `429` | Rate limited (e.g. too many delivery-code attempts) |

---

## 2. Enums

```ts
type UserRole      = 'admin' | 'shipper' | 'driver';
type TruckType     = 'open' | 'covered' | 'refrigerated';
type TripStatus    = 'scheduled' | 'in_progress' | 'completed' | 'cancelled';
type LoadStatus    = 'open' | 'matched' | 'delivered' | 'cancelled';
type RequestStatus = 'pending' | 'accepted' | 'rejected' | 'delivered' | 'cancelled';
```

### Status flows

```
Request:  pending ──accept──▶ accepted ──deliver(code)──▶ delivered
             │  ├──reject──▶ rejected
             │  ├──trip left, no answer (automatic)──▶ rejected
             │  └──cancel──▶ cancelled
             └──cancel──▶ cancelled
accepted ──cancel──▶ cancelled   (only while the trip is still `scheduled`; admin: any time)

Load:     open ──request accepted──▶ matched ──request delivered──▶ delivered
            │  ▲
            │  └── request rejected / cancelled / load cancelled (load goes back to open)
            └── cancel (owner, no active request)──▶ cancelled

Trip:     scheduled ──▶ in_progress ──▶ completed
              └──────────▶ cancelled
```

Rules:

- A load has **at most one active request** (`pending` or `accepted`) at a time.
- Only `scheduled` trips accept new requests and appear in matches.
- A `pending` request is **rejected automatically** once its trip is no longer
  `scheduled` or its `departureTime` has passed, and its load goes back to
  `open`. The server checks every 5 minutes, so it can take up to 5 minutes.
- A request can be **cancelled** by its shipper while `pending`, or by the
  shipper or the trip's driver while `accepted` **and the trip is still
  `scheduled`**. After the trip has left, only an admin can cancel it
  (section 5.11). Cancelling an `accepted` request frees its capacity on the
  trip's segments immediately and returns the load to `open`.
- A load can be **cancelled** by its owner only while `open` and with no
  active request (section 5.5). A `matched` load is cancelled indirectly by
  cancelling its accepted request.
- A trip can move to `completed` only when none of its requests is still
  `accepted` (undelivered); otherwise `409 TRIP_HAS_UNDELIVERED_REQUESTS`
  (section 5.4). An admin may force it (section 5.11).

---

## 3. Business rules (computed by the backend only)

These are calculated **only on the server**. The frontend shows the numbers it
receives and never recomputes them, so the demo can never show two different
prices for the same request.

### 3.1 Segments and remaining capacity

A trip with stops `S0 → S1 → S2 → S3` has segments `S0→S1`, `S1→S2`, `S2→S3`.

- A request from stop `i` to stop `j` (`i < j`) **occupies** segments `i … j-1`.
- `usedKg(segment)` = sum of `weightKg` of the trip's requests with status
  `accepted` or `delivered` that occupy that segment. `pending` requests do
  **not** reserve capacity.
- Cancelling an `accepted` request removes its weight from `usedKg`
  immediately — capacity is freed on the next read, for everyone.
- `remainingKg(segment)` = `trip.capacityKg − usedKg(segment)`.
- Remaining capacity for a pickup→dropoff pair = the **minimum**
  `remainingKg` over the segments it occupies.

### 3.2 Matching (a trip matches a load when all are true)

1. `trip.status === 'scheduled'`
2. The trip has a stop at `load.pickupCityId` and a later stop at `load.dropoffCityId` (`pickup.order < dropoff.order`)
3. `pickupStop.expectedTime >= load.readyTime`
4. Remaining capacity for that pair `>= load.weightKg`
5. The trip's driver is not the load's owner

Sort: `totalPrice` ascending, then `pickupStop.expectedTime` ascending.

### 3.3 Price

`totalPrice = trip.pricePerKg × weightKg` (integer SYP). Stored on the request
when it is created, so a later price change on the trip does not change
existing requests.

### 3.4 Contact details and delivery code (privacy)

| Data | Shipper sees it | Driver sees it | Admin sees it |
| --- | --- | --- | --- |
| Driver `name`, rating | Always | — | Always |
| Driver `phone` | Only when request is `accepted` or `delivered` | — | Always |
| Shipper `name` | — | Always | Always |
| Shipper `phone` | — | Only when request is `accepted` or `delivered` | Always |
| `deliveryCode` | Only when request is `accepted` | **Never** | **Never** |

When it is hidden, the field is `null` (it is still present in the JSON).
Admin request views come from `/admin/requests` (section 5.11); `deliveryCode`
is `null` there too, in every state.

- `deliveryCode`: 6 random digits, generated when the driver accepts.
- The shipper passes the code to whoever receives the goods. The driver gets it
  from the receiver at drop-off and submits it to close the request.

---

## 4. Shared response shapes

These shapes are reused by several endpoints.

### `UserSummary`

```json
{ "id": "6750a1...", "name": "Abu Khaled", "phone": null, "ratingAvg": 4.6, "ratingCount": 12 }
```

`ratingAvg` is `null` when `ratingCount` is `0`.

### `City`

```json
{ "id": "6750c3...", "name": "طرطوس", "nameEn": "Tartus", "corridorOrder": 3 }
```

### `Stop`

```json
{ "id": "6750d2...", "order": 1, "cityId": "6750c3...", "cityName": "طرطوس", "expectedTime": "2026-12-01T07:30:00.000Z" }
```

### `Segment`

```json
{ "fromOrder": 1, "toOrder": 2, "fromCityName": "طرطوس", "toCityName": "حمص", "usedKg": 1200, "remainingKg": 300 }
```

### `Truck`

```json
{ "id": "6750b1...", "type": "covered", "capacityKg": 1500, "plateNumber": "اللاذقية 123456" }
```

### `Trip`

```json
{
  "id": "6750e1...",
  "status": "scheduled",
  "driver": { "id": "6750a2...", "name": "Abu Khaled", "phone": null, "ratingAvg": 4.6, "ratingCount": 12 },
  "truck": { "id": "6750b1...", "type": "covered", "capacityKg": 1500, "plateNumber": "اللاذقية 123456" },
  "capacityKg": 1500,
  "pricePerKg": 150,
  "stops": [
    { "id": "6750d1...", "order": 0, "cityId": "6750c0...", "cityName": "اللاذقية", "expectedTime": "2026-12-01T06:00:00.000Z" },
    { "id": "6750d2...", "order": 1, "cityId": "6750c3...", "cityName": "طرطوس",   "expectedTime": "2026-12-01T07:30:00.000Z" },
    { "id": "6750d3...", "order": 2, "cityId": "6750c4...", "cityName": "حمص",     "expectedTime": "2026-12-01T09:00:00.000Z" },
    { "id": "6750d4...", "order": 3, "cityId": "6750c5...", "cityName": "دمشق",    "expectedTime": "2026-12-01T11:00:00.000Z" }
  ],
  "segments": [
    { "fromOrder": 0, "toOrder": 1, "fromCityName": "اللاذقية", "toCityName": "طرطوس", "usedKg": 0,   "remainingKg": 1500 },
    { "fromOrder": 1, "toOrder": 2, "fromCityName": "طرطوس",   "toCityName": "حمص",   "usedKg": 500, "remainingKg": 1000 },
    { "fromOrder": 2, "toOrder": 3, "fromCityName": "حمص",     "toCityName": "دمشق",  "usedKg": 0,   "remainingKg": 1500 }
  ],
  "originCityId": "6750c0...",
  "destinationCityId": "6750c5...",
  "departureTime": "2026-12-01T06:00:00.000Z",
  "returnOfTripId": null,
  "createdAt": "2026-11-30T18:00:00.000Z",
  "updatedAt": "2026-11-30T18:00:00.000Z"
}
```

- `capacityKg` is copied from the truck when the trip is created.
- `originCityId`, `destinationCityId` and `departureTime` come from the first and last stop.

### `Load`

```json
{
  "id": "6750f1...",
  "status": "open",
  "owner": { "id": "6750a3...", "name": "Um Ahmad", "phone": null, "ratingAvg": null, "ratingCount": 0 },
  "productType": "tomatoes",
  "weightKg": 800,
  "pickupCityId": "6750c3...",
  "pickupCityName": "طرطوس",
  "dropoffCityId": "6750c4...",
  "dropoffCityName": "حمص",
  "readyTime": "2026-12-01T07:00:00.000Z",
  "notes": "Boxes, keep in shade",
  "activeRequestId": null,
  "createdAt": "2026-11-30T19:00:00.000Z",
  "updatedAt": "2026-11-30T19:00:00.000Z"
}
```

### `Request`

```json
{
  "id": "675101...",
  "status": "accepted",
  "loadId": "6750f1...",
  "tripId": "6750e1...",
  "productType": "tomatoes",
  "weightKg": 800,
  "pickupStop":  { "id": "6750d2...", "order": 1, "cityId": "6750c3...", "cityName": "طرطوس", "expectedTime": "2026-12-01T07:30:00.000Z" },
  "dropoffStop": { "id": "6750d3...", "order": 2, "cityId": "6750c4...", "cityName": "حمص",   "expectedTime": "2026-12-01T09:00:00.000Z" },
  "pricePerKg": 150,
  "totalPrice": 120000,
  "driver":  { "id": "6750a2...", "name": "Abu Khaled", "phone": "+963912345678", "ratingAvg": 4.6, "ratingCount": 12 },
  "shipper": { "id": "6750a3...", "name": "Um Ahmad",  "phone": null, "ratingAvg": null, "ratingCount": 0 },
  "deliveryCode": "482913",
  "acceptedAt": "2026-11-30T19:10:00.000Z",
  "deliveredAt": null,
  "myRating": null,
  "createdAt": "2026-11-30T19:05:00.000Z",
  "updatedAt": "2026-11-30T19:10:00.000Z"
}
```

The example above is what the **shipper** sees. Section 3.4 decides which of
`driver.phone`, `shipper.phone` and `deliveryCode` are filled for each viewer.
`myRating` is the rating the current user gave on this request (`{ "score": 5, "comment": "..." }`) or `null`.

---

## 5. Endpoints

Quick map from screens to endpoints:

| # | Screen | Endpoints |
| --- | --- | --- |
| 1 | Home / role choice / sign-in | `POST /auth/register`, `POST /auth/login`, `GET /auth/me`, `GET /cities` |
| 2 | Add load | `POST /loads` |
| 3 | Match results | `GET /loads/:id/matches` |
| 4 | Request details (price, WhatsApp, code) | `POST /requests`, `GET /requests/:id` |
| 5 | Add trip (incl. return trip) | `GET /trucks/mine`, `POST /trucks`, `POST /trips` |
| 6 | Incoming requests | `GET /requests/incoming`, `PATCH /requests/:id` |
| 7 | My requests | `GET /requests/mine`, `GET /loads/mine` |
| — | Delivery | `POST /requests/:id/deliver` |
| — | Pitch numbers | `GET /stats/corridor` |
| 8 | Admin: overview | `GET /admin/overview`, `GET /stats/corridor` |
| 9 | Admin: users | `GET /admin/users`, `GET /admin/users/:id`, `PATCH /admin/users/:id/active` (+ legacy `/users` CRUD) |
| 10 | Admin: trips | `GET /admin/trips`, `GET /admin/trips/:id`, `PATCH /admin/trips/:id/status` |
| 11 | Admin: loads | `GET /admin/loads`, `GET /admin/loads/:id`, `POST /admin/loads/:id/cancel` |
| 12 | Admin: requests | `GET /admin/requests`, `GET /admin/requests/:id`, `POST /admin/requests/:id/cancel`, `POST /admin/requests/:id/reset-delivery-attempts` |
| 13 | Admin: ratings & audit | `GET /admin/ratings`, `DELETE /admin/ratings/:id`, `GET /admin/audit-log` |

### 5.1 Auth

#### `POST /auth/register` (public)

Extends the existing endpoint with `name`, `phone` and `role`.

```json
{
  "email": "farmer1@example.com",
  "password": "at-least-12-chars",
  "name": "Um Ahmad",
  "phone": "+963933111222",
  "role": "shipper"
}
```

- `role`: `shipper` or `driver` only (`admin` is rejected with `400`).
- `phone`: required, E.164.

**201** → same `TokenPair` the existing auth returns, with `user` extended:

```json
{
  "accessToken": "eyJ...",
  "refreshToken": "eyJ...",
  "tokenType": "Bearer",
  "expiresIn": 900,
  "refreshExpiresIn": 604800,
  "user": { "id": "6750a3...", "email": "farmer1@example.com", "role": "shipper", "name": "Um Ahmad", "phone": "+963933111222" }
}
```

**409** `EMAIL_TAKEN`

#### `POST /auth/login`, `POST /auth/refresh`, `POST /auth/logout`

Unchanged from the current implementation (see `THUNDERCLIENT_AUTH_TESTING.md`).
`user` in the response gets `name` and `phone` like register.

#### `GET /auth/me` (any role)

**200** → `{ "id", "email", "role", "name", "phone", "ratingAvg", "ratingCount" }`

### 5.2 Cities

#### `GET /cities` (public)

The corridor cities, sorted by `corridorOrder`. Seeded, read-only in the MVP.

**200** → `City[]`

```json
[
  { "id": "6750c0...", "name": "اللاذقية", "nameEn": "Latakia",  "corridorOrder": 0 },
  { "id": "6750c1...", "name": "جبلة",    "nameEn": "Jableh",   "corridorOrder": 1 },
  { "id": "6750c2...", "name": "بانياس",  "nameEn": "Baniyas",  "corridorOrder": 2 },
  { "id": "6750c3...", "name": "طرطوس",   "nameEn": "Tartus",   "corridorOrder": 3 },
  { "id": "6750c4...", "name": "حمص",     "nameEn": "Homs",     "corridorOrder": 4 },
  { "id": "6750c5...", "name": "دمشق",    "nameEn": "Damascus", "corridorOrder": 5 }
]
```

### 5.3 Trucks (driver)

#### `POST /trucks` (driver)

```json
{ "type": "covered", "capacityKg": 1500, "plateNumber": "اللاذقية 123456" }
```

- `capacityKg`: integer, 100 to 40000.

**201** → `Truck`

#### `GET /trucks/mine` (driver)

**200** → `Truck[]`

### 5.4 Trips (driver)

#### `POST /trips` (driver)

```json
{
  "truckId": "6750b1...",
  "pricePerKg": 150,
  "stops": [
    { "cityId": "6750c0...", "expectedTime": "2026-12-01T06:00:00.000Z" },
    { "cityId": "6750c3...", "expectedTime": "2026-12-01T07:30:00.000Z" },
    { "cityId": "6750c4...", "expectedTime": "2026-12-01T09:00:00.000Z" },
    { "cityId": "6750c5...", "expectedTime": "2026-12-01T11:00:00.000Z" }
  ],
  "returnOfTripId": null
}
```

Validation (`400`):

- `stops`: 2 to 10 items, in travel order; the server assigns `order` 0, 1, 2…
- No city appears twice; every `expectedTime` is later than the previous one; the first one is in the future.
- `pricePerKg`: integer, 1 or more.

Business errors:

| Status | `code` | When |
| --- | --- | --- |
| 403 | `TRUCK_NOT_YOURS` | The truck belongs to another driver |
| 404 | `TRUCK_NOT_FOUND` | |
| 409 | `INVALID_RETURN_TRIP` | `returnOfTripId` is set, but that trip is not yours, or this trip's first city is not that trip's last city, or this trip starts before that one ends |

**201** → `Trip`

#### `GET /trips/mine` (driver)

Query: `status` (optional, `TripStatus`). Sorted by `departureTime` ascending.

**200** → `Trip[]`

#### `GET /trips/:id` (driver who owns it, or any shipper)

**200** → `Trip`

#### `PATCH /trips/:id/status` (driver who owns it)

```json
{ "status": "in_progress" }
```

Allowed moves: `scheduled → in_progress`, `in_progress → completed`,
`scheduled → cancelled`. Cancelling a trip also rejects all its `pending`
requests and returns their loads to `open`.

Moving to `completed` is refused while any request on the trip is still
`accepted` (undelivered): `409 TRIP_HAS_UNDELIVERED_REQUESTS`. `pending`
requests are rejected and their loads reopened, same as on cancel. An admin
may force completion (section 5.11).

**200** → `Trip` · **409** `INVALID_STATUS_TRANSITION`, `TRIP_HAS_ACCEPTED_REQUESTS` (cannot cancel with accepted requests), `TRIP_HAS_UNDELIVERED_REQUESTS` (cannot complete with accepted requests)

### 5.5 Loads (shipper)

#### `POST /loads` (shipper)

```json
{
  "productType": "tomatoes",
  "weightKg": 800,
  "pickupCityId": "6750c3...",
  "dropoffCityId": "6750c4...",
  "readyTime": "2026-12-01T07:00:00.000Z",
  "notes": "Boxes, keep in shade"
}
```

- `productType`: string, 2 to 50 chars (free text, e.g. `tomatoes`, `potatoes`, `citrus`).
- `weightKg`: integer, 1 to 40000.
- `pickupCityId` ≠ `dropoffCityId`, and both must exist.
- `notes`: optional, up to 300 chars.
- `Idempotency-Key` header (optional, 8–64 chars): within 24 h, the same key
  from the same user with the same body replays the original `201` response
  and creates nothing; the same key with a different body →
  `409 IDEMPOTENCY_KEY_REUSED`.

**201** → `Load` · **409** `IDEMPOTENCY_KEY_REUSED`

#### `GET /loads/mine` (shipper)

Query: `status` (optional, `LoadStatus`). Newest first.

**200** → `Load[]`

#### `GET /loads/:id` (shipper who owns it)

**200** → `Load`

#### `GET /loads/:id/matches` (shipper who owns it)

Runs the matching rules from section 3.2.

**200** → `Match[]`

```json
[
  {
    "trip": { "...": "Trip, driver.phone is null" },
    "pickupStop":  { "id": "6750d2...", "order": 1, "cityId": "6750c3...", "cityName": "طرطوس", "expectedTime": "2026-12-01T07:30:00.000Z" },
    "dropoffStop": { "id": "6750d3...", "order": 2, "cityId": "6750c4...", "cityName": "حمص",   "expectedTime": "2026-12-01T09:00:00.000Z" },
    "remainingCapacityKg": 1000,
    "pricePerKg": 150,
    "totalPrice": 120000,
    "isReturnTrip": false
  }
]
```

**409** `LOAD_NOT_OPEN` (the load is already matched, delivered or cancelled)

#### `POST /loads/:id/cancel` (shipper who owns it)

Only from `open` and with no active request (`pending` or `accepted`). Sets
the load to `cancelled`; it can no longer be matched or requested. A `matched`
load is cancelled indirectly by cancelling its accepted request (5.6).

**200** → `Load` · **404** `LOAD_NOT_FOUND` · **403** `LOAD_NOT_YOURS` ·
**409** `INVALID_STATUS_TRANSITION` (not `open`), `LOAD_HAS_ACTIVE_REQUEST`

### 5.6 Requests

#### `POST /requests` (shipper)

```json
{ "loadId": "6750f1...", "tripId": "6750e1..." }
```

The server finds the pickup and dropoff stops from the load's cities, checks
the matching rules again, and stores the price.

| Status | `code` | When |
| --- | --- | --- |
| 403 | `LOAD_NOT_YOURS` | |
| 404 | `LOAD_NOT_FOUND`, `TRIP_NOT_FOUND` | |
| 409 | `LOAD_NOT_OPEN` | Load is not `open` |
| 409 | `LOAD_HAS_ACTIVE_REQUEST` | Load already has a `pending` or `accepted` request |
| 409 | `TRIP_NOT_MATCHING` | Rules 1, 2, 3 or 5 of section 3.2 fail |
| 409 | `CAPACITY_EXCEEDED` | Rule 4 fails |
| 409 | `IDEMPOTENCY_KEY_REUSED` | `Idempotency-Key` header was used within 24 h with a different body |

`Idempotency-Key` header (optional, 8–64 chars): within 24 h, the same key
from the same user with the same body replays the original `201` response
and creates nothing; the same key with a different body →
`409 IDEMPOTENCY_KEY_REUSED`.

**201** → `Request` with `status: "pending"`

#### `GET /requests/mine` (shipper)

Query: `status` (optional). Newest first.

**200** → `Request[]`

#### `GET /requests/incoming` (driver)

Requests on the current driver's trips. Query: `status` (optional, e.g.
`pending`), `tripId` (optional). Newest first.

**200** → `Request[]`

#### `GET /requests/:id` (the shipper or the driver on it)

**200** → `Request`

#### `PATCH /requests/:id` (driver on the trip)

```json
{ "status": "accepted" }
```

`status`: `accepted` or `rejected`, only from `pending`.

- **accepted:** capacity is checked again, `deliveryCode` is generated,
  `acceptedAt` is set, the load becomes `matched`.
- **rejected:** the load goes back to `open`.

**200** → `Request` · **409** `INVALID_STATUS_TRANSITION`, `CAPACITY_EXCEEDED`

**Unanswered requests:** if the driver neither accepts nor rejects before
the trip leaves (`departureTime` passed, or the trip is no longer
`scheduled`), the server rejects the request within 5 minutes and the load
goes back to `open`, so the shipper can request another trip. The frontend
shows it like any other `rejected` request.

#### `POST /requests/:id/cancel` (shipper who owns it, or the driver on the trip)

- **Shipper:** from `pending`, or from `accepted` while the trip is still
  `scheduled` (before `departureTime`).
- **Driver** (the one assigned to the trip): from `accepted` while the trip
  is still `scheduled`. After the trip has left, only an admin can cancel
  (section 5.11).

The load goes back to `open`. Cancelling an `accepted` request frees its
capacity on the trip's segments immediately (section 3.1).

**200** → `Request` · **403** `LOAD_NOT_YOURS`/`FORBIDDEN` (not your request) ·
**409** `INVALID_STATUS_TRANSITION`

#### `POST /requests/:id/deliver` (driver on the trip)

```json
{ "deliveryCode": "482913" }
```

Only from `accepted`. On success: `status: "delivered"`, `deliveredAt` set,
the load becomes `delivered`.

**200** → `Request` · **409** `INVALID_STATUS_TRANSITION` · **400** `INVALID_DELIVERY_CODE` · **429** after 5 wrong attempts on the same request in 15 minutes

### 5.7 Ratings (nice-to-have)

#### `POST /requests/:id/rating` (the shipper or the driver on it)

```json
{ "score": 5, "comment": "On time, careful with the boxes" }
```

- Only on `delivered` requests. The shipper rates the driver, the driver rates the shipper. One rating per user per request.
- `score`: integer 1 to 5. `comment`: optional, up to 300 chars.

**201** → `{ "id", "requestId", "score", "comment", "createdAt" }` · **409** `NOT_DELIVERED`, `ALREADY_RATED`

### 5.8 Stats (for the pitch)

#### `GET /stats/corridor` (any role)

The two measurable numbers for the presentation: cost per kg and truck
occupancy.

**200**

```json
{
  "baselineCostPerKg": 250,
  "platformAvgCostPerKg": 150,
  "savingsPercent": 40,
  "avgOccupancyPercent": 72,
  "deliveredRequests": 18,
  "deliveredKg": 14200,
  "returnTripsWithLoad": 5
}
```

- `baselineCostPerKg`: from the field interviews, set in config (`BASELINE_COST_PER_KG`).
- `platformAvgCostPerKg`: `sum(totalPrice) / sum(weightKg)` over delivered requests.
- `avgOccupancyPercent`: over completed and in-progress trips, the average of
  `usedKg / capacityKg` per segment, weighted equally per segment.
- `returnTripsWithLoad`: trips with `returnOfTripId` that have at least one delivered request.
- Before anything is delivered, `platformAvgCostPerKg` and `savingsPercent` are `null`; before any trip has started, `avgOccupancyPercent` is `null`. The frontend shows "—" instead of a number.

### 5.9 Security (applies to every endpoint)

- **CORS:** browsers may call the API only from the frontends in `CORS_ORIGINS` (default: `https://b4f-hackathon-frontend.vercel.app` and `http://localhost:5173`). Allowed headers: `Content-Type`, `Authorization`.
- **Rate limits** per client IP, answered with `429` when exceeded: 100 requests/minute overall; `POST /auth/login` and `POST /auth/register` 5/minute; `POST /auth/refresh` 20/minute. The frontend shows "too many attempts, wait a minute" on `429`.
- **Security headers** (Helmet) on every response.
- **Timeout:** a request that takes longer than 10 s is answered with `408 REQUEST_TIMEOUT` (`REQUEST_TIMEOUT_MS` on the server).

### 5.10 API docs (Swagger)

`GET /docs` (public) serves Swagger UI, and `GET /docs-json` the OpenAPI
document. It lists every endpoint with its body and query fields, and lets
you try them after pasting an access token in **Authorize**. This file stays
the source of truth for business rules and error codes. The server can turn
the docs off with `SWAGGER_ENABLED=false`.

### 5.11 Admin (admin only)

The admin dashboard API. Every endpoint requires `role: "admin"`; shippers
and drivers get `403`. This is the supported path for the dashboard — the
legacy `/users` CRUD below is kept for compatibility.

**General rules**

- **Pagination:** the only exception to "lists are plain arrays". List
  endpoints take `page` (default 1) and `limit` (default 20, max 100) and
  answer `{ "items": [], "page": 1, "limit": 20, "total": 0 }`.
- **`reason`:** every mutating action requires a body field `reason`
  (string, 5–300 chars), else `400`. Each action writes one audit-log entry
  (see `GET /admin/audit-log`).
- **Filters:** list endpoints accept `status` where it makes sense, plus `q`
  (case-insensitive text search) on users (name/email), loads
  (productType/notes) and trips (city names).
- **Privacy:** admin sees both parties' `name`, `phone` and rating on any
  request — but `deliveryCode` is **always `null`**, in every state (3.4).
- **Section 3 still applies:** no admin endpoint can force a request to
  `delivered` or `accepted`. Every status change goes through the same
  capacity and status rules as the normal flow; a cancelled `accepted`
  request frees its segments exactly like a normal cancel.

#### `GET /admin/overview` (admin)

One call for the dashboard home.

**200**

```json
{
  "users": { "shipper": 4, "driver": 2, "admin": 1, "disabled": 1 },
  "trips": { "scheduled": 3, "in_progress": 1, "completed": 3, "cancelled": 0 },
  "loads": { "open": 5, "matched": 1, "delivered": 9, "cancelled": 0 },
  "requests": { "pending": 2, "accepted": 1, "rejected": 1, "delivered": 7, "cancelled": 0 },
  "stuck": {
    "acceptedOnDepartedTrips": 1,
    "tripsInProgressOver24h": 0,
    "lockedDeliveries": 0,
    "openLoadsOlderThan7Days": 2
  },
  "stats": { "baselineCostPerKg": 250, "platformAvgCostPerKg": 128 }
}
```

- `users.disabled`: accounts with `isActive: false`.
- `acceptedOnDepartedTrips`: `accepted` requests whose trip is no longer
  `scheduled` or is past `departureTime` — they can never be delivered on
  time and need an admin.
- `tripsInProgressOver24h`: `in_progress` trips whose `departureTime` is
  more than 24 h ago.
- `lockedDeliveries`: `accepted` requests currently inside the 5-wrong-code
  lock (attempts ≥ 5 within the last 15 minutes).
- `openLoadsOlderThan7Days`: `open` loads created more than 7 days ago.
- `stats`: the same numbers as `GET /stats/corridor`.

#### `GET /admin/users` (admin)

Query: `role`, `isActive` (`true`/`false`), `q`, `page`, `limit`.

**200** → paginated list of `AdminUser`:

```json
{ "id": "…", "email": "farmer1@example.com", "role": "shipper", "name": "Um Ahmad",
  "phone": "+963933111222", "isActive": true, "ratingAvg": 4.6,
  "ratingCount": 12, "createdAt": "…", "updatedAt": "…" }
```

#### `GET /admin/users/:id` (admin)

**200** → `AdminUser` · **404** `USER_NOT_FOUND`

#### `PATCH /admin/users/:id/active` (admin)

```json
{ "isActive": false, "reason": "Confirmed fake account after user report" }
```

Sets `isActive`. A disabled user gets `403 ACCOUNT_DISABLED` on login,
refresh and every authenticated call — existing tokens included.

**200** → `AdminUser` · **400** missing/invalid `reason` or body ·
**404** `USER_NOT_FOUND` · **409** `CANNOT_DISABLE_SELF` (cannot disable
your own admin account) · **409** `LAST_ADMIN` (cannot disable the last
active admin)

#### `GET /admin/trips` (admin)

Query: `status`, `driverId`, `q`, `page`, `limit`.

**200** → paginated `Trip[]` — the section 4 `Trip` shape, but `driver.phone`
is filled for admin.

#### `GET /admin/trips/:id` (admin)

**200** → `{ "...": "Trip (admin visibility)", "requests": [ Request… ] }` —
the full trip with segments plus every request on it, any status.
**404** `TRIP_NOT_FOUND`

#### `PATCH /admin/trips/:id/status` (admin)

```json
{ "status": "cancelled", "reason": "Driver unreachable for 3 days" }
```

`status`: `completed` or `cancelled`, from `scheduled` or `in_progress` only.

- **cancelled:** rejects every `pending` request **and** cancels every
  `accepted` one; all affected loads go back to `open`; capacity is freed.
- **completed:** like the driver flow — `pending` requests are rejected and
  loads reopened; `accepted` requests block it with
  `TRIP_HAS_UNDELIVERED_REQUESTS` unless the body also has
  `"forceCancelUndelivered": true`, in which case they become `cancelled`,
  their loads `open`, and the trip completes.

**200** → `Trip` · **400** missing/invalid `reason` or body ·
**404** `TRIP_NOT_FOUND` · **409** `INVALID_STATUS_TRANSITION`,
`TRIP_HAS_UNDELIVERED_REQUESTS`

#### `GET /admin/loads` (admin)

Query: `status`, `ownerId`, `q`, `page`, `limit`.

**200** → paginated `Load[]` with owner summary.

#### `GET /admin/loads/:id` (admin)

**200** → `Load` · **404** `LOAD_NOT_FOUND`

#### `POST /admin/loads/:id/cancel` (admin)

Same rule as the shipper cancel (5.5): only from `open` with no active
request. Body requires `reason`.

**200** → `Load` · **400** missing/invalid `reason` · **404** `LOAD_NOT_FOUND` ·
**409** `INVALID_STATUS_TRANSITION`, `LOAD_HAS_ACTIVE_REQUEST`

#### `GET /admin/requests` (admin)

Query: `status`, `tripId`, `loadId`, `locked` (`true` = only requests inside
the delivery-code lock), `page`, `limit`.

**200** → paginated `Request[]` — section 4 shape with admin visibility:
both phones filled, `deliveryCode` always `null`.

#### `GET /admin/requests/:id` (admin)

**200** → `Request` (admin visibility) · **404** `REQUEST_NOT_FOUND`

#### `POST /admin/requests/:id/cancel` (admin)

From `pending` **or** `accepted`, regardless of trip status or departure
time. Sets the request `cancelled`, frees its capacity, returns the load to
`open`. Requests already `delivered`, `rejected` or `cancelled` →
`409 INVALID_STATUS_TRANSITION`.

**200** → `Request` · **400** missing/invalid `reason` · **404** `REQUEST_NOT_FOUND` ·
**409** `INVALID_STATUS_TRANSITION`

#### `POST /admin/requests/:id/reset-delivery-attempts` (admin)

Only on `accepted` requests: clears the wrong-code counter and the
15-minute window, so the driver can try again immediately. No status
change. Body requires `reason`.

**200** → `Request` · **400** missing/invalid `reason` · **404** `REQUEST_NOT_FOUND` ·
**409** `INVALID_STATUS_TRANSITION`

#### `GET /admin/ratings` (admin)

Query: `requestId`, `fromUserId`, `toUserId`, `page`, `limit`.

**200** → paginated rating entries:

```json
{ "id": "…", "requestId": "…",
  "fromUser": { "id": "…", "name": "…", "role": "shipper" },
  "toUser":   { "id": "…", "name": "…", "role": "driver" },
  "score": 5, "comment": "On time", "createdAt": "…" }
```

#### `DELETE /admin/ratings/:id` (admin)

Deletes the rating, then **recomputes** the rated user's `ratingAvg` and
`ratingCount` from scratch (`ratingAvg` → `null` when the count reaches 0).
Body requires `reason`.

**204** · **400** missing/invalid `reason` · **404** `RATING_NOT_FOUND`

#### `GET /admin/audit-log` (admin)

Every mutating admin action above writes one entry. Query: `action`,
`adminId`, `page`, `limit`.

**200** → paginated entries:

```json
{
  "items": [
    { "id": "…", "adminId": "…", "adminEmail": "admin@localhost",
      "action": "request.cancel", "targetType": "request", "targetId": "…",
      "reason": "Driver unresponsive for 3 days", "createdAt": "…" }
  ],
  "page": 1, "limit": 20, "total": 0
}
```

`action` names mirror the endpoint: `user.disable`, `user.enable`,
`trip.status`, `load.cancel`, `request.cancel`,
`request.reset-delivery-attempts`, `rating.delete`.

#### Legacy `/users` CRUD (existing, admin only)

Pre-dates the contract; kept for compatibility. `/admin/users*` above is
the supported path for the dashboard.

- `POST /users` — create `{email, password (12+ chars), role
  (admin|shipper|driver), name, phone (E.164, required unless `admin`)}` →
  `201` `PublicUser` · `409` duplicate email
- `GET /users` → `PublicUser[]`, `GET /users/:id` → `PublicUser`
  (`{id, email, role, name, phone}` — no `isActive`/ratings in this shape)
- `PATCH /users/:id` — partial update of the same fields; a new `password`
  is re-hashed → `PublicUser`
- `DELETE /users/:id` → `204`. **Hard-deletes the user with no cascade** —
  their loads, trips, requests and ratings keep dangling references. Prefer
  `/admin/users/:id/active` for disabling an account.

---

## 6. Backend notes (changes to the existing code)

1. `UserRole`: replace `user` with `shipper` and `driver` (keep `admin`).
2. `User` schema: add `name` (required), `phone` (required), `ratingAvg` (default `null`), `ratingCount` (default `0`).
3. `RegisterDto`: add `name`, `phone`, `role` (`@IsIn(['shipper','driver'])`). `forbidNonWhitelisted` is on, so the frontend must not send fields that are not in the contract. The duplicate-email `ConflictException` needs `code: 'EMAIL_TAKEN'` added.
4. Global `toJSON` transform on every schema: `_id → id`, drop `__v` and `passwordHash`.
5. `HttpExceptionFilter` already spreads the exception body, so business errors are thrown like:
   `throw new ConflictException({ statusCode: 409, error: 'Conflict', code: 'CAPACITY_EXCEEDED', message: '...' })`.
6. Suggested modules: `cities`, `trucks`, `trips` (stops embedded as an array inside the trip document), `loads`, `requests`, `ratings`, `stats`.
7. Accepting a request must re-check capacity inside the same operation, so two drivers' accepts (or two clicks) can't overbook a segment.
8. Seed script for the demo: the 6 corridor cities, 2 drivers with trucks, 2 shippers, 3 scheduled trips (one of them a return trip) and a few delivered requests so `/stats/corridor` shows real numbers. Demo passwords live in the seed file, not in this document. The seed should also add a few **stuck cases** for the admin demo: an `accepted` request on an `in_progress` trip, a delivery locked by 5 wrong codes, and a duplicate `open` load.
9. New `admin` module (owner: Muhyar) implementing section 5.11. Admin reads go through the Mongoose models like everyone else; every mutation reuses the existing guarded-write + transaction logic — no duplicated capacity code — and writes an `AuditLog` document.
10. New shared schemas in `src/database/schemas/` (shared PR on `src/database/**`): `AuditLog` and `IdempotencyKey`. Idempotency records are scoped per user + key, store the original response, and expire after 24 h.
11. `User.isActive` (default `true`); auth rejects disabled accounts with `403 ACCOUNT_DISABLED` on login, refresh and authenticated calls.
12. `POST /loads/:id/cancel` belongs to Qahtan (shipper side); the `/admin/*` variants live in the admin module.

## 7. Frontend notes

1. Until the backend is ready, mock with the example JSON in this file. Keep
   the same field names and fetch from one `api` module, so switching to the
   real server only changes the base URL.
2. Do not compute price, capacity or matching in the UI. Display what the API returns.
3. WhatsApp button: show it only when the other party's `phone` is not `null`;
   link to `https://wa.me/<phone without +>`.
4. On `401`, call `POST /auth/refresh` once, then retry; if that fails, go to sign-in.
5. `POST /loads` and `POST /requests`: send a fresh `Idempotency-Key` per form submit, and reuse the same key when retrying after a `408` or a network error so a retry can't create a duplicate.
6. Admin pages render only when `user.role === 'admin'`; they never compute numbers (display what the API returns), always send `reason` (5–300 chars) on mutating calls, and handle `403 ACCOUNT_DISABLED` by sending the user back to sign-in.

## 8. Out of the MVP

Payments, multiple corridors, live GPS, push notifications,
editing a trip's stops after creation, partial loads (splitting one load
across trucks), deleting users' data / GDPR export, admin-created trips or
loads on behalf of users, bulk admin actions.

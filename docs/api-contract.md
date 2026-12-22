# API contract (Node REST backend)

**Full backend contract for the API team: [`docs/BACKEND_API_SPEC.md`](BACKEND_API_SPEC.md)** (models, every route, rules, seed, acceptance tests).
Machine-readable list: **`mock/endpoints.json`**. Seed data: **`mock/data/*.json`**.
Business rules and MongoDB schemas: **`docs/ARCHITECTURE.md`**.
The app runs against the mock until the backend is ready (`EXPO_PUBLIC_USE_MOCKS=true`).

Base URL: `EXPO_PUBLIC_API_URL` (e.g. `http://<host>:4000/api/v1`) · Auth: `Authorization: Bearer <accessToken>`
Dates: ISO-8601 UTC strings. The app sends/receives UTC and shows local time.

## Response shapes
- Single: `{ "data": { ... } }`
- List: `{ "data": [ ... ], "meta": { "total": 12, "page": 1, "limit": 50 } }`
- Error: `{ "error": { "code": "CAPACITY_FULL", "message": "...", "details": { ... } } }`

| HTTP | code | When |
|---|---|---|
| 401 | UNAUTHORIZED, INVALID_CREDENTIALS, INVALID_TOKEN | not logged in / bad login |
| 403 | FORBIDDEN, ACCOUNT_INACTIVE | role not allowed |
| 404 | NOT_FOUND, ROUTE_NOT_FOUND | |
| 422 | VALIDATION_ERROR | bad input |
| 422 | DOG_ALREADY_BOOKED | dog has an overlapping open stay (`details.bookingId`) |
| 422 | CAPACITY_FULL | peak occupancy in the dates would exceed capacity (`details.peak`, `details.capacity`) |
| 422 | INVALID_STATE | status change / edit not allowed from current status |
| 422 | HAS_OPEN_BOOKINGS | archiving a dog with open stays |
| 422 | OVERPAYMENT | payment larger than the balance due (`details.balanceDue`) |
| 409 | WAIVER_OUTDATED | waiver text changed since the page loaded (`details.version`, `details.contentHash`) |
| 422 | CAPACITY_BELOW_OCCUPANCY | capacity set lower than dogs checked in now |

## Endpoints
| Method | Path | Roles | Notes |
|---|---|---|---|
| POST | /auth/login | public | `{email,password}` -> `{accessToken,refreshToken,user}` |
| POST | /auth/register | public | creates a `user` (customer) account |
| POST | /auth/refresh | public | `{refreshToken}` -> `{accessToken}` |
| POST | /auth/logout | any | |
| GET / PATCH | /me | any | current user |
| GET | /users | admin | filters: role, status, search |
| GET / PATCH | /users/:id | admin | change role / status |
| GET | /dogs | admin, staff | `search`, `status` = active (default) / archived / all; sorted by name |
| GET | /dogs/:id | admin, staff | |
| POST | /dogs | admin | name, ownerName, ownerPhone required; `documents[]` (images/PDF, ≤10 MB, ≤10) |
| PATCH | /dogs/:id | admin | partial update; `status: archived` blocked while open stays exist |
| GET | /bookings | admin, staff | `from`,`to` (overlap), `status`, `dogId`, `paymentStatus` (`due` = balance > 0); sorted by checkIn; includes `dog` summary and payment totals |
| GET | /bookings/:id | admin, staff | |
| POST | /bookings | admin | `{dogId, checkIn, checkOut, kennel?, pricePerNight?, notes?}` -> status `confirmed` |
| PATCH | /bookings/:id | admin | edit dates/dog/kennel/price/notes (confirmed or checked_in only) |
| PATCH | /bookings/:id/status | admin, staff | check in / check out / cancel (see state machine) |
| POST | /bookings/:id/payments | admin | `{amount, type: advance\|payment\|refund, method: cash\|upi\|card\|bank, note?, receivedAt?}` |
| DELETE | /bookings/:id/payments/:paymentId | admin | remove a mistaken payment |
| GET | /settings | admin, staff | capacity, default times, price |
| PATCH | /settings | admin | capacity (≥ dogs checked in now), pricePerNight, default times, facilityName |
| GET | /admin/dashboard | admin, staff | capacity, occupiedNow, today in/out, next 7 days, upcoming, paymentsDue |
| GET | /admin/occupancy | admin, staff | `from`,`to` = `YYYY-MM-DD`; per day: occupied (peak), available, checkIns, checkOuts |
| GET | /admin/billing | admin | `from`,`to` ISO; stays checking in that range: expected, received, due, advances, counts; `collected` = payments received in the range; outstanding all-time |

## File uploads (Phase 2)
`POST /uploads` multipart `file` (image/* or application/pdf, ≤ 10 MB) -> `{ data: { url, mimeType, size, name } }`.
The app then saves the returned `url` in `dog.documents[].uri`. In mock mode the local file URI is stored instead.

## Questionnaires ("Know Your Dog", server-first - no app screen yet)
| Method | Path | Roles | Notes |
|---|---|---|---|
| POST | /questionnaires | public | multipart: `answers` (JSON string), `website` (honeypot), `documents` (0-5 images/PDF, ≤ 10 MB); rate-limited per IP; -> `201 { id, createdAt }` |
| GET | /questionnaires | admin, staff | `status` (new/reviewed/archived), `search` (dog name, owner name, phone); newest first |
| GET | /questionnaires/:id | admin, staff | complete submission in one call: every answer, documents, review info incl. `reviewedByName` |
| PATCH | /questionnaires/:id | admin | `status`, `dogId` (existing dog or null); the app sends only `{status: 'reviewed'}` |

Full rules: `docs/BACKEND_API_SPEC.md` §7.12.

## Waivers ("Boarding Consent & Waiver", app screen `/waiver`)
| Method | Path | Roles | Notes |
|---|---|---|---|
| GET | /waivers/current | public | `{ version, contentHash, content, consents[{ key, label, shortLabel, required }] }`; ETag = contentHash |
| POST | /waivers | public | JSON `{ version, contentHash, parentName, dogName, phone, consents, typedSignature, signature: { width, height, strokes }, questionnaireId?, website }` -> `201 { id, signedAt, version }`; 409 `WAIVER_OUTDATED` if the text changed; rate-limited per IP |
| GET | /waivers | admin, staff | `search` (parent, dog, phone), `from`/`to` on signedAt; newest first |
| GET | /waivers/:id | admin, staff | full signed record incl. consents with stored labels, signature + SVG |
| GET | /waivers/:id/document | admin, staff | printable HTML; Bearer header or `?token=<accessToken>` |
| PATCH | /waivers/:id | admin | only `dogId` / `questionnaireId` (signed content is immutable) |

Full rules: `docs/BACKEND_API_SPEC.md` §7.13.

## Drop-off checklists (step 3, app screen `/checklist`)
| Method | Path | Roles | Notes |
|---|---|---|---|
| POST | /checklists | public | JSON `{ parentName, dogName, phone, items[{ id, section, text, checked }], website }` -> `201 { id, createdAt }`; rate-limited per IP |
| GET | /checklists | admin, staff | `status` (new/reviewed), `search` (dog, parent, phone); newest first; items `{ id, status, createdAt, parentName, dogName, phone, checkedCount, totalCount }` |
| GET | /checklists/:id | admin, staff | complete submission incl. every line and `reviewedByName` |
| PATCH | /checklists/:id | admin | `{ status: new|reviewed }` (Mark reviewed) |

Full rules: `docs/BACKEND_API_SPEC.md` §7.14.

## Dog parent app (role `user`)
| Method | Path | Roles | Notes |
|---|---|---|---|
| GET | /me/dogs | user | dog parent's own active dogs (`Dog` without `notes`); links team-created dogs with the same phone first |
| POST | /me/dogs | user | `Dog` fields minus ownerId/ownerName/ownerPhone/status/notes (owner from profile) -> `201 Dog` |
| GET | /me/dogs/:id | user | own dog only (404 otherwise) |
| PATCH | /me/dogs/:id | user | partial update, same fields as POST |
| GET | /me/bookings | user | `scope` = upcoming / past / all; own stays with payments (view only) |
| POST | /me/bookings | user | `{dogId, checkInDate, checkOutDate, notes?}` (YYYY-MM-DD) -> `201 Booking` status `pending`, source `app`; 422 DOG_ALREADY_BOOKED / CAPACITY_FULL / messages |
| GET | /me/bookings/:id | user | one own stay |
| POST | /me/bookings/:id/cancel | user | pending request any time; confirmed stay until 24 h before check-in (422 CANCEL_WINDOW_PASSED); else 422 INVALID_STATE |
| GET | /availability | any signed-in | `from`, `to` (max 92 days) -> `{days[{date, status: available\|few\|full\|closed\|past}], checkInTime, checkOutTime, pricePerNight, currency, maxNights}` |
| GET | /calendar-rules | admin, staff | closed dates / special capacity not ended yet: `{id, from, to, kind: closed\|capacity, capacity, note}` |
| POST | /calendar-rules | admin | `{from, to, kind, capacity?, note?}` -> `201`; used by availability, requests (422 DATE_CLOSED / CAPACITY_FULL) and confirming |
| DELETE | /calendar-rules/:id | admin | remove a rule |
| GET | /notices | any signed-in | notice board, pinned first; dog parents get current ones only: `{id, title, message, pinned, showUntil, active}` |
| POST | /notices | admin | `{title, message, pinned?, showUntil?}` -> `201 Notice` |
| PATCH | /notices/:id | admin | edit / pin |
| DELETE | /notices/:id | admin | delete |
| GET | /auth/otp/config | public | phone login provider: `{provider: firebase\|dev\|off}` |
| POST | /auth/otp/request | public | dev provider only: `{phone}` -> code written to the API log |
| POST | /auth/otp/verify | public | `{firebaseIdToken}` or `{phone, code}` -> `{status: signed_in, accessToken, refreshToken, user}` or `{status: needs_signup, signupToken, phone}` |
| POST | /auth/otp/signup | public | `{signupToken, name, email}` -> `201 AuthResponse` (new dog parent, no password). Email + password login keeps working |

Confirming a pending request (`PATCH /bookings/:id/status {status: confirmed}`) checks capacity. Full rules: `docs/BACKEND_API_SPEC.md` §7.15, §7.16 (closed dates, special capacity, notice board) and §7.17 (phone + OTP login).

## Booking money fields (derived by server)
- `amountPaid` = Σ advances + payments − refunds
- `balanceDue` = (cancelled ? 0 : totalAmount) − amountPaid (negative = to refund)
- `paymentStatus` = `paid` (balance 0) · `partial` · `unpaid` · `overpaid` (balance < 0)

## Booking status flow
```
pending ──► confirmed ──► checked_in ──► checked_out
   │            │
   └────────────┴──► cancelled
```
`pending` is reserved for future customer-app requests. Admin-created bookings start as `confirmed`.

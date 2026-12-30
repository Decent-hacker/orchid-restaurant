# Orchid Restaurant, Bihar Sharif

A rebuild of the private Orchid evaluation site: homepage, table ordering by QR code, staff desk, shared bills and table bookings. It runs on this computer with test data. It is not connected to the real restaurant, takes no real payment and sends no email.

## Start

Needs Node 22 or newer.

```
npm ci
npm run setup
npm run dev
```

`npm run setup` creates `.dev.vars` with a new staff key, builds the local database and imports the 265 dishes. It is safe to run again. After fetching a newer version, run `npm run db:migrate` before `npm run dev`. Then open:

| Page | Address |
| --- | --- |
| Homepage | http://localhost:5173/ |
| Menu | http://localhost:5173/dine |
| Ordering at a table | Open a table from Staff, Table QR codes. The link carries that table's secret code |
| Staff desk | http://localhost:5173/staff (the main key is `STAFF_ACCESS_KEY` in `.dev.vars`. With it, add a key for each person under Team) |
| Privacy and terms | http://localhost:5173/privacy |

Online booking starts closed. Open it under Staff, Reservations, Booking settings and tables.

## Checks

| Command | What it does |
| --- | --- |
| `npm run check` | Lint, types, 192 tests, the production build, and a search for keys in the source and in the files browsers receive |
| `npm run test:browser` | The whole evening in Edge or Chrome with two guest phones and the staff desk, and four phones sharing one table. Uses its own throwaway database. Needs `npm run build` first |
| `npm run test:browser -- --features` | The same with the later features on |
| `npm run test:security` | Attacks the built site in 14 usual ways, tries to order without a table card, guesses phone codes, pushes into a shared table, writes to pages, reads the API from another website and floods it, over HTTP and in a real browser. Uses its own throwaway database. Needs `npm run build` first |
| `npm run test:recovery` | Copies the local database, restores a backup of the copy, interrupts a migration, then repeats the browser journey |

To run the 192 tests with the later features on, set `TEST_FEATURES=arrival,waitlist,preorders,service,sharedtable`.

## Later features

Check-in and table moves, the waitlist, preorders, extra service requests and [several guests on one bill](docs/shared-tables.md) are built but off. To try them, set this in `.dev.vars` and restart:

```
OPERATIONS_FEATURES=arrival,waitlist,preorders,service,sharedtable
```

## Where things are

| Folder | Contents |
| --- | --- |
| `app/` | Pages, styles and the two API addresses |
| `components/` | Screens for home, dining, staff and private guest links |
| `worker.ts` | The front door. Every request and reply except photos and scripts passes through it |
| `lib/server/security.ts` | Protective headers, page policy, who may call the API, and the request ceiling, in one place |
| `lib/server/` | Rules: orders, billing, payments, bookings, waitlist, staff access |
| `lib/shared/` | Money, time and types used by both sides |
| `migrations/` | Database changes in order. Add a new file, never edit an old one |
| `data/catalog.json` | The menu, with a source for every price and photo |
| `tests/` | Rule tests, and `tests/browser/` for the browser journey |
| `docs/` | [Features](docs/features.md), [shared tables](docs/shared-tables.md), [approvals still needed](docs/approvals.md), [running and releasing](docs/operations.md), [checks before going live](docs/launch-checks.md), [comparison with the reference](docs/comparison.md) |

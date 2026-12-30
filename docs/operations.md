# Running and releasing

Nothing has been deployed. The deployment steps below are written from the configuration and have not been run. Do not deploy, print QR cards for guests or switch on live payment without written approval in [approvals](approvals.md).

## People

| Role | Name |
| --- | --- |
| Release owner | To be named |
| Service desk during opening hours | To be named |
| Refunds and payment differences | To be named |
| Database backups | To be named |

## Release to staging

1. Create a D1 database and put its id under `env.staging` in `wrangler.jsonc`.
2. Set secrets with `npx wrangler secret put STAFF_ACCESS_KEY --env staging`. Use at least 16 characters, 24 in production, and not a repeated pattern, or nobody can sign in. The Razorpay webhook secret needs at least 16 too, or online payment stays off. Never put a secret in `wrangler.jsonc`.
3. Apply migrations: `npx wrangler d1 migrations apply DB --remote --env staging`.
4. Import the menu: `npx wrangler d1 execute DB --remote --env staging --file seed/catalog.sql`.
5. Build with `CLOUDFLARE_ENV=staging`, then deploy `dist/server/wrangler.json`.
6. Keep the address private, for example behind Cloudflare Access. The Razorpay webhook address must stay reachable.

For every later release, apply the migrations first and deploy the code after that. New code may need a column that the old database does not have. On this computer the same step is `npm run db:migrate`.

Production is the same with `env.production`, plus the restaurant's own domain under `routes`. Its spare `workers.dev` and preview addresses are switched off, so nobody can reach it around the domain's firewall.

Live Razorpay keys are ignored unless `ENVIRONMENT` is `production`, `LIVE_PAYMENTS_APPROVED` is `yes` and Turnstile is set. Test keys are ignored in production, because a published test card would mark a real bill as paid. A missing or mistyped `ENVIRONMENT` counts as production.

Before opening to guests, go through [checks before going live](launch-checks.md).

## Settings for opening day

| Setting | What it does | Without it |
| --- | --- | --- |
| `GUEST_USE_APPROVED=yes` | Takes away the sentences that say this is a private test. Works only when `ENVIRONMENT` is `production`. Set it after the restaurant has approved guest use and has read the privacy page, because that page then counts | Every page says orders do not reach the real kitchen, and search engines are asked to stay away |
| `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY` | The bot check | Online booking and the waitlist stay closed on the live site. Staff see a note. Ordering at the table works |
| `GUEST_DATA_DAYS` | Removes guests' details after this many days, 30 to 3650 | Details stay until somebody deletes them |

The first and the last belong under `vars` in `wrangler.jsonc`. The Turnstile secret key is a secret.

A local build copies `.dev.vars` into `dist/server/`. Do not share or upload the `dist` folder.

## Backup and restore

- Backup: `npx wrangler d1 export DB --remote --env production --output backup.sql`. It contains guest names and phone numbers, so store it securely.
- Restore into a new, empty database first: `npx wrangler d1 execute <new database> --remote --file backup.sql`. Compare the counts, then change the database id.
- `npm run test:recovery` proves both steps on a copy of the local database.

## Undo a release

1. `npx wrangler rollback` returns to the earlier code.
2. Leave the database as it is. No migration changes or removes a stored row, so the earlier code still works.
3. To stop one later feature, remove its name from `OPERATIONS_FEATURES`. Going back to a release from before personal staff keys means everyone signs in with the main key again. A release from before kitchen keys does not know them and opens the whole desk to them, so remove those people under Team first.
4. To stop bookings, switch off Accept reservations in the staff desk.

## Staff sign-in and shared Wi-Fi

- Guests and staff share one public address, so a browser that has signed in once keeps a mark for 180 days. Wrong keys typed on a guest's phone then cannot lock that browser out. The mark opens nothing without the key.
- Sign in once on every staff tablet before opening. A new tablet can be made to wait up to 15 minutes if somebody on the same Wi-Fi is guessing keys at that moment.
- Give each person their own key: sign in with the main key, open Team, add the name and write the key down. It is shown once. Keep the main key for the owner.
- For the kitchen, choose "Only the kitchen screen" under "Their key opens". That key shows dishes, tables and notes, and can start a dish and mark it ready. It shows no names, prices, bills or table codes and cannot confirm money. To change somebody's kind of key, remove them and add them again.
- When somebody leaves or loses a tablet, press Remove or New key next to their name. Their browsers stop at once and nobody else is disturbed.
- If the main key itself is lost, change `STAFF_ACCESS_KEY`. That signs everyone out and cancels every mark. Personal keys still work afterwards.

## Table cards

- Each table's QR code carries a secret, and a new bill needs it. Anyone can still read the menu without one. An invite from a seated guest works without the code.
- The codes are made when staff first open the desk. They stay the same after a restart, a release or a new staff key, so printed cards keep working. They are part of the database, so a restored backup brings back the codes it held.
- If a card was photographed or lost, press Replace code under Staff, Table QR codes, then print and place the new card. The old one stops at once. Guests already seated keep their bill.
- A guest whose camera does not work types the code printed under the QR code. Staff can also open the table from the floor plan.

## Known limits

- A guest who copied a table's code can still send an order from home until staff replace that code. Staff see and accept every order before it is cooked, so check that the table is occupied.
- There are two kinds of personal key: the whole desk without Team, and the kitchen screen. There is nothing in between, for example a waiter who may not confirm cash.
- One table can ask for 40 codes in 10 minutes and 83 a day, and open 40 bills in 10 minutes. That keeps one prankster from using up the restaurant's 1,000 text messages a day. Several people at several tables still could.
- Changes made with the main key appear in the history without a name, and so do changes from before personal keys.
- The request ceiling in `wrangler.jsonc` (3000 a minute from one connection) stops one careless or hostile visitor. An attack from thousands of addresses has to be stopped by Cloudflare's own firewall and DDoS protection on the domain.
- The security tests cover known attacks. They do not replace an outside penetration test before launch.

## Names and numbers of guests

With `GUEST_DATA_DAYS` set, the first staff sign-in of a day removes what is older: names, mobile numbers, email addresses, notes, the text of reviews and complaints, and names on old receipts. Bills, payments, bank references, ratings and points stay. A bill that is still unpaid keeps its names until it is settled. The privacy page tells guests the number of days.

- Choose the number before opening. If it is set after a long time, each sign-in clears 1,000 bills until everything old is gone.
- Backups made earlier still hold the details, and so do Cloudflare's own restore points for a while. Delete old backup files as well.

To delete one guest who asks, put the number in place of the example. This is for [shared tables](shared-tables.md). The orders stay, without a name.

```powershell
npx wrangler d1 execute DB --remote --env production --command "UPDATE visit_members SET name = '', diner_id = NULL WHERE diner_id = (SELECT id FROM diners WHERE phone = '919800000000'); DELETE FROM join_requests WHERE diner_id = (SELECT id FROM diners WHERE phone = '919800000000'); DELETE FROM diner_passes WHERE diner_id = (SELECT id FROM diners WHERE phone = '919800000000'); DELETE FROM phone_codes WHERE phone = '919800000000'; DELETE FROM diners WHERE phone = '919800000000';"
```

## Watch

- Every reply has an `X-Request-Id`. Unexpected failures are logged as `request_failed` with that id and no guest details.
- `upkeep_failed` means the daily clean-up did not finish. Nobody is kept from signing in, and the next sign-in tries again.
- Refused keys, codes, payments and bot checks are logged as `security_refused` with a reason and no personal details. Set an alert for many in a short time.
- Payments that do not match the provider, refunds and bank disputes appear under Staff, Payments.
- Every staff change is kept in `staff_audit`, and booking changes in `reservation_events`. The latest 100 are in plain words under Team.
- An outside check should open `/privacy` and `/api/restaurant?action=menu`.

## Payment problems

- The app never refunds or reverses a charge. The person named above does it in the Razorpay dashboard and tells the guest.
- A refund or a bank dispute does not change the bill here. It is shown to staff, and the bill still shows as paid.
- A payment that arrives late is matched to its bill or share, if the amount is unchanged and nobody has asked to pay the bill another way. It never starts a second charge.
- For a bank transfer, look for the money in the restaurant's own bank account. A guest's screenshot proves nothing. Staff see a warning when the same reference was given before.
- Money that arrives after a bill was settled in cash is flagged for staff and not credited twice.

## Packages

All packages are pinned in `package-lock.json`. `npm audit` on 29 December 2026 listed 4 moderate warnings. All come from `fflate`, inside `@vercel/og`, inside vinext, which draws social preview images. This site does not use that part and it is not in the build. The only offered fix is an incompatible older vinext, so check again when vinext updates.

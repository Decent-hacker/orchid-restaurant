# Several guests, one table, one bill

Guests at one table scan the same QR code, each with their own phone. Everyone has their own basket and orders. The table has one bill. The switch is `sharedtable` in `OPERATIONS_FEATURES`, off by default. While it is off, everything works as before.

## What happens

| Step | On the phone | On the server |
| --- | --- | --- |
| First scan | Name, mobile number, 6-digit code | A new visit opens with this guest as host |
| Next scans | The same, then "Almost at your table" | A join request waits for a yes. No second visit opens |
| Yes or no | The host, or staff under Guest requests | The waiting phone's token starts to work, or never does |
| Stop waiting | "Stop waiting" | The request ends, and nobody is asked about this guest any more |
| Invite | The host gives a code, valid for 30 minutes | The friend joins without waiting |
| Reload, or a new phone | Same place. A new phone needs the number and a new code | The newest phone holds the place, the older one stops |
| Order | Own basket, own orders under "Your meal" | `orders.member_id` keeps who ordered |
| Bill | One bill. Equal dishes with the same portion, spice and price are one row | Worked out by the server from every order that is not cancelled |
| Asking for the bill | No phone can order any more | Staff can press "Let guests order again" until a payment has started |
| Left without paying | The old phones can only see their own bill | Staff press "Guests left without paying". The table is free at once. The bill waits under Payments |
| Closed | Every phone stops | Orders, bill and names stay. The next guests get a new visit |

Table states map to what was already there: open is `status = 'open'`, bill requested is `payment_requested = 1`, settled is `status = 'paid'`, closed is `status = 'closed'`. Guests who left without paying are `left_at`, on a bill that is still open.

## Who sees what

| | Host | Other guests | Staff | Printed or downloaded bill |
| --- | --- | --- | --- | --- |
| Dishes and total | Yes | Yes | Yes | Yes |
| Who ordered, and their notes | Yes | Only their own | Yes | No |
| Names at the table | Yes | Own name, and how many guests | Yes | No |
| Mobile number | Last 4 digits while somebody waits | No | Last 4 digits | No |

A host has no staff rights and cannot cancel another guest's order.

## Text messages

Codes are sent through [MSG91 SendOTP](https://docs.msg91.com/otp/sendotp). Set `MSG91_AUTH_KEY` and `MSG91_TEMPLATE_ID`. The template must contain `##OTP##`. In India the sender and the template normally have to be registered first (DLT), so ask MSG91 before planning a date.

| Setting | What guests get |
| --- | --- |
| Both keys set | A text message |
| No keys, `development`, `test` or `staging` | The code is shown on the page, marked as a test copy |
| No keys, `production` or no `ENVIRONMENT` | No code and no seat. Staff see a warning and seat guests themselves. The check is never skipped |

Staff seat a guest without a mobile number from the floor overview: choose the table, Open guest menu, then "seat this guest without a number". This works only in a browser that is signed in as staff, and the history records it. Each table opened this way keeps its own seat and basket, so one tablet can serve several tables. The page forgets the guest's name and number once they are seated.

Limits: 6 digits, valid 5 minutes, 5 tries, one use. A new code after 30 seconds, 5 in 30 minutes and 10 a day for one number, 40 in 10 minutes and 83 a day for one table, 1,000 a day for the restaurant. Indian mobile numbers only. A code is sent only to somebody with the table's code or an invite. A confirmed number is remembered on that browser for 30 days.

## Actions

All are `POST /api/restaurant`. The existing `session`, `joinSession` and `invite` actions ask for more while the switch is on.

| Action | Who | Does |
| --- | --- | --- |
| `phoneCode`, `phoneVerify` | Somebody at the table | Sends a code, then gives a pass for the number |
| `session` | Pass and table code | Opens the table, returns to it, or starts waiting |
| `joinSession` | Pass and invite | Joins at once |
| `joinStatus`, `joinStop` | A waiting phone | Waiting, accepted, declined or ended. The second one stops waiting |
| `joinAnswer` | Host | Yes or no |
| `joinReview`, `hostChange` | Staff | Yes or no, a new host |
| `guestsLeft`, `billReopen` | Staff | Free the table of an unpaid bill, order again |

`state` gains `party`, and `mine` and `by` on orders. The staff reply gains `party`, `guestsLeft`, `guestName`, `operations.joins` and `operations.phoneCheck`.

## Database

`migrations/0011_shared_tables.sql` adds the tables `diners`, `diner_passes`, `phone_codes` and `join_requests`, and the columns `visits.shared` and `visit_members.name`, `diner_id` and `seen_at`. It changes no existing row. The database itself refuses a second open shared visit at a table, a second host and the same number twice on one bill.

`migrations/0012_guests_left.sql` adds the column `visits.left_at` and builds the index for one open bill per table again, without the bills of guests who left.

`migrations/0010_staff_members.sql` adds the staff keys, and `migrations/0014_kitchen_keys.sql` the smaller key for the kitchen.

`migrations/0015_forget_guests.sql` adds the column `visits.cleared_at` for bills whose names were removed. `0013` and `0016` add indexes and one stored total, so requests stay quick after years.

## Switching it off

Remove `sharedtable` from `OPERATIONS_FEATURES` and restart. Guests who are seated keep their bill and can pay. Leave the database as it is. The earlier code also runs on it.

## Known limits

- The names and numbers are kept until somebody deletes them, or until `GUEST_DATA_DAYS` is set. How long to keep them is a decision for the restaurant. [Running and releasing](operations.md) has both.
- If the host has left, staff press Make host for another guest. The app does not guess.
- A table where nobody ordered is free again after 15 minutes without any open phone. A table with an order never is. Staff press "Guests left without paying". The bill then stays under Payments until somebody pays it. There is no way to write it off, because that is a decision for the restaurant.
- The host cannot send a guest away again after letting them in. Staff cannot either, except by closing the whole visit.
- The restaurant is the only one in this installation, so records carry a table and a visit but no restaurant id. The menu has no discounts, so the bill shows none.
- Phones refresh every 5 seconds, and a waiting phone asks every 3 seconds.
- MSG91 was tested only against a stand-in, because there is no account yet.

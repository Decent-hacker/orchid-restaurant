# Routes and features

## Pages

| Address | Opens |
| --- | --- |
| `/` | Homepage. `#story`, `#photos` and `#visit` jump to their sections |
| `/dine` | Menu, meal, service and bill. `?category=Starters` opens a category, `?table=5` fills in the table |
| `/staff` | Staff desk with eight sections, behind a staff key. The main key also opens Team |
| `/privacy` | Privacy and dining terms |
| `/arrive`, `/waitlist` | Private guest links. They work only while the matching later feature is on |
| `/api/restaurant` | All guest, staff and booking actions |
| `/api/payments/razorpay` | Signed payment events only |

## First release: matches the private reference

Homepage, 265-dish menu, table QR codes, visits and bill invites, orders, kitchen stations, service requests, bill splitting, cash confirmation by staff, receipts, feedback, reward points, noughts and crosses, Spice Quiz, table bookings.

## Second release: off by default

| Switch | Adds |
| --- | --- |
| `arrival` | Check-in link and QR code, occasion and seating wishes, table moves, closing one table, no-show review |
| `waitlist` | Private waiting status and a 15-minute table hold |
| `preorders` | Dishes chosen with a booking, approved and handed to the kitchen by staff |
| `sharedtable` | Several guests with their own phones, names and orders on one table bill. See [shared tables](shared-tables.md) |
| `service` | Sold-out dishes stay visible, cutlery and other requests, private issue reports, staff alerts |

## Left out on purpose

- Shared live editing of one basket. An invite shares the bill, not the draft.
- Automatic waitlist messages.
- Online payment, email and the bot challenge stay hidden until their keys are set. See [approvals](approvals.md).

## Differences from the reference

The look is the same. These small behaviours were added:

- A table's QR code carries a secret, so nobody can order from outside. The card shows the code in small print and staff have a Replace code button. A guest who did not scan sees one more box, Table code, before taking a seat. The reference opens any table from its number alone.
- A dish name in the basket opens that dish again for editing.
- Individual payments can be divided equally or by dish.
- When an order cannot be sent, the basket itself says why. In the reference that message is hidden behind the open basket on a phone.
- Connection errors are written in plain words instead of "Failed to fetch".
- Escape closes the phone navigation and returns focus to its button.
- When a booking time has just been taken, the free times refresh.
- When a price changes before an order is sent, the menu reloads and the draft is kept.
- Staff see payments that do not match the provider's record, refunds, bank disputes, and bank references that were given twice.
- Booking a table and joining the waitlist run the bot check once Turnstile keys are set. It stays out of sight unless a visitor has to do something. On the live site both stay closed until the keys are there, and staff see why. Test copies work without them.
- A waitlist holds 60 parties at a time. A party that has waited 12 hours is taken off it.
- Until the restaurant has approved guest use, every page says it is a private test. After that those sentences are gone. `GUEST_USE_APPROVED` in [running and releasing](operations.md) switches this.
- The bill has a print view, and printed QR cards leave out the "Skip to content" link.
- Staff sign in with a key only. The main key comes from the server settings. Under Team it gives each person a key of their own, for the whole desk or only for the kitchen screen, and the history shows who did what. Two paragraphs on the privacy page were reworded to match this.

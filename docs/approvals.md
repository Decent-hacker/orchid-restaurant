# Inputs and approvals

Nothing on this page has been approved by the restaurant yet. Until it is, the build keeps the safe value in the last column. Do not write keys, bank details or passwords here.

## Photos and menu

| Input | Count | Source | Reuse right | If refused |
| --- | --- | --- | --- | --- |
| Swiggy listing photos | 137 | Swiggy menu page | Not confirmed | Replace with a labelled illustration or no photo |
| Dish reference photos | 80 | Earlier reference build | Not confirmed | Same |
| AI serving illustrations | 48 | Earlier reference build, labelled on every card | Owner to accept | Remove the photo |
| Interior photos | 2 | Zomato and Restaurant Guru, credited on the page | Not confirmed | The restaurant's own photos |
| Stock food photos on the homepage | 5 | Earlier reference build | Licence not found | Replace |
| Prices from photographed menus | 175 | 97 from the current photo, 78 from an older one | Prices to be confirmed | |
| Prices from Swiggy | 90 | Delivery prices, may differ from the dining room | Prices to be confirmed | |

Every dish stores its source, label and link in `data/catalog.json`.

## Decisions for the restaurant

| Decision | Value used for testing |
| --- | --- |
| Tax and service charge | None added |
| Allergens | Shown as "Not confirmed" on every dish |
| Opening hours | 11:00 to 22:00 |
| Tables | 12 tables with 4 seats each |
| Booking rules | Every 30 minutes, 90-minute visit, 15-minute gap, 60 minutes' notice, 30 days ahead, changes until 120 minutes before |
| Online booking | Closed |
| No-show grace period | 15 minutes |
| Waitlist hold | 15 minutes |
| Reward points | 1 point per ₹100 of food. Evaluation only, not redeemable |
| Kitchen stations | Taken from the reference menu |
| Phone and address | +91 91288 18825, Karma Complex, Ramchandrapur, as on the reference |
| Payment methods | Cash confirmed by staff. Bank transfer appears only when details are set |
| Refunds | Not available in the app. Someone must be named to handle them |
| Wi-Fi | "Ask the team" message until set |
| Coupons | None |
| Several guests on one bill | Off. When on, a mobile number is needed, and the host or staff let each guest in |
| Keeping guests' names and mobile numbers | No limit set. They stay until deleted by hand. Any number from 30 to 3650 days can be set in `GUEST_DATA_DAYS` |

## Services not tested with their real test accounts

| Service | Needed | State now |
| --- | --- | --- |
| Razorpay | Test keys and a webhook secret, and a public staging address | Hidden. Tested only against a stand-in |
| Turnstile | Site key and secret | Hidden. Tested only against a stand-in. Online booking and the waitlist stay closed on the live site until it is set |
| Resend | API key and approved sender | Hidden. Tested only against a stand-in |
| MSG91 text messages | Account, `MSG91_AUTH_KEY`, an approved template and its id | Test copies show the code on the page. Production refuses guests until it is set. Tested only against a stand-in |

## Sign-off

| Item | Approved by | Date |
| --- | --- | --- |
| Menu, prices and allergens | | |
| Photos and logo | | |
| Hours, tables and booking rules | | |
| Tax, payment methods and refunds | | |
| How long to keep guests' mobile numbers | | |
| What to do with bills of guests who left without paying | | |
| Staff accounts and kitchen stations | | |
| Privacy page and dining terms, read as they stand | | |
| Guest use, which takes away the "private test" sentences (`GUEST_USE_APPROVED`) | | |
| Public release | | |

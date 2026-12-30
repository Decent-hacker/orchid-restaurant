# Checks before going live

Run these against staging, with Razorpay test keys. Never run them against the live restaurant or anybody else's site. `npm run test:security` does most of this by itself on a local copy. The commands here prove that the deployed copy behaves the same.

Everything is written for Windows PowerShell. Paste the setup first and keep the same window open.

While `sharedtable` is on, sitting down needs a name and a checked mobile number. Take the seat for these checks on a phone, or run them with the switch off and do the shared table list at the end afterwards.

## Setup

```powershell
$site = "https://YOUR-STAGING-ADDRESS"
$code = "CODE UNDER THE QR OF TABLE 5"

$csrf = [guid]::NewGuid().ToString()
$cookie = $(if ($site -like "https:*") { "__Host-orchid_csrf" } else { "orchid_dev_csrf" }) + "=$csrf"
function Send($data, $token = "none", $origin = $site) {
  $data | ConvertTo-Json -Depth 5 -Compress | curl.exe -s -w "`nHTTP %{http_code}" -X POST "$site/api/restaurant" -H "Origin: $origin" -H "Content-Type: application/json" -H "X-Orchid-CSRF: $csrf" -H "Cookie: $cookie" -H "Authorization: Bearer $token" --data-binary "@-"
}
```

## Payment

**1. A made-up payment message.** Expect `401` and `bad_signature`. While online payment is off, expect `409` and `not_configured`.

```powershell
'{"event":"payment.captured"}' | curl.exe -s -w "`nHTTP %{http_code}" -X POST "$site/api/payments/razorpay" -H "X-Razorpay-Signature: fake" --data-binary "@-"
```

**2. Sit down at table 5 and pick a dish.** Expect a price in rupees.

```powershell
$token = ((Send @{ action = "session"; table = 5; tableCode = $code })[0] | ConvertFrom-Json).token
$dish = (curl.exe -s "$site/api/restaurant?action=menu" | ConvertFrom-Json).items[0]
$dish.price
```

**3. Order it for ₹1.** Expect `200`, and a `total` equal to the price above, not 1.

```powershell
$order = @{ action = "order"; idempotencyKey = [guid]::NewGuid().ToString(); items = @(@{ menuId = $dish.id; quantity = 1; portion = "full"; spice = "medium"; note = ""; addOn = $false; price = 1; total = 1 }) }
Send $order $token
```

**4. Send the same order again.** Expect the same order `id`. The kitchen sees one order.

```powershell
Send $order $token
```

**5. A minus quantity.** Expect `400`.

```powershell
$order.idempotencyKey = [guid]::NewGuid().ToString(); $order.items[0].quantity = -1
Send $order $token
```

**6. Say "I have paid" without paying.** Expect `400` and `payment_not_verified`, or `409` while online payment is off. The bill stays unpaid.

```powershell
Send @{ action = "razorpayVerify"; razorpay_order_id = "order_x"; razorpay_payment_id = "pay_x"; razorpay_signature = "x" } $token
```

**7. Mark a bill paid as a guest.** Expect `401` and `staff_required`.

```powershell
Send @{ action = "settle"; sessionId = "x" } $token
```

## Sign-in and access

**8. Read a bill without a pass.** Expect `401`.

```powershell
curl.exe -s -w "`nHTTP %{http_code}" "$site/api/restaurant?action=state" -H "Authorization: Bearer made-up"
```

**9. Sit down with a wrong table code.** Expect `403`.

```powershell
Send @{ action = "session"; table = 5; tableCode = "AAAAAAAA" }
```

**10. Guess the staff key ten times.** Expect `401` eight times, then `429`. A new device on your network then waits up to 15 minutes to sign in. A tablet that has signed in before is not affected.

```powershell
1..10 | ForEach-Object { (Send @{ action = "staffLogin"; key = "guess-number-$_-aaaaaaaa" })[-1] }
```

**11. Act from another website.** Expect `403`.

```powershell
Send @{ action = "invite" } $token "https://evil.example"
```

## Site

**12. Another website reads the API.** Expect `403` and no `access-control-allow-origin` line.

```powershell
curl.exe -s -D - -o NUL -H "Origin: https://evil.example" "$site/api/restaurant?action=menu"
```

**13. Protective headers.** Expect `content-security-policy`, `strict-transport-security`, `x-frame-options: DENY`, `x-content-type-options: nosniff` and `referrer-policy`.

```powershell
curl.exe -s -D - -o NUL "$site/dine"
```

**14. Write to a page.** Expect `405`.

```powershell
curl.exe -s -o NUL -w "HTTP %{http_code}" -X POST "$site/dine"
```

**15. Private files.** Expect `404` four times.

```powershell
"/.dev.vars", "/.env", "/.git/config", "/wrangler.jsonc" | ForEach-Object { curl.exe -s -o NUL -w "$_ HTTP %{http_code}`n" "$site$_" }
```

**16. Plain http.** Staging and production only. Expect `301` or `308` and an `https` address.

```powershell
curl.exe -s -o NUL -w "HTTP %{http_code} %{redirect_url}" ($site -replace "^https", "http")
```

## By hand, with a Razorpay test account

None of these has been done yet. They need the account and a public staging address.

| Do this | Expect |
| --- | --- |
| Pay a bill with a Razorpay test card | The bill turns paid only after the signed message arrives |
| Open the paid message in the Razorpay dashboard and send it again | Still one payment, one receipt, one set of points |
| Close the phone's browser right after paying | The bill still turns paid |
| Let a test card fail, then pay again | One payment |
| Ask for cash on one share while another phone opens online checkout for it | Only one of the two is accepted |
| Refund the test payment in the dashboard | Staff see the refund under Payments. The bill does not change by itself |
| Put the test keys on the production copy | Online payment stays hidden |

## On the live address, before the first guest

| Do this | Expect |
| --- | --- |
| Open `/`, `/dine`, `/privacy` and `/staff` after `GUEST_USE_APPROVED=yes` | No page says private, test or evaluation |
| Open Staff, Reservations with the Turnstile keys missing | A note says why online booking is closed. A visitor sees no free times |
| Set the keys and book a table on a phone | The booking arrives, and Turnstile's dashboard counts one check |
| Sign in on the kitchen tablet with a kitchen key | Only the kitchen screen, without names, prices or bills |

## Shared tables, only when the switch is on

| Do this | Expect |
| --- | --- |
| Sit down with a real phone | The code arrives as a text message and is not shown on the page |
| Type a wrong code five times | The code stops working, also the right one |
| Scan the same table with a second phone | It waits. It shows no dish, name or total before the host says yes |
| Take a photo of the QR code and open it at home | The same wait. Staff see the request too and can say no |
| Order from both phones, then download the bill | One bill, no names and no numbers |
| Let a guest order, then press "Guests left without paying" and scan the same table with another phone | The new phone gets its own empty bill. The old bill waits under Payments |
| Open the guest menu of two tables from the floor overview on one tablet, and order at both | Each page keeps its own table and basket |
| Remove the MSG91 keys on staging with `ENVIRONMENT=production` | Guests are refused, staff see a warning and can seat them |

## Settings outside the code

**Razorpay**

- Use separate webhook secrets for test and live. Each needs at least 16 random characters.
- Send three events to `/api/payments/razorpay`: `payment.captured`, `refund.processed` and `payment.dispute.created`.
- Set payment capture to automatic. A bill counts only captured money.
- Turn on two-step sign-in for everyone with dashboard access.

**Cloudflare**

- Give production its own domain under `routes` in `wrangler.jsonc`. The spare `workers.dev` and preview addresses are switched off for production, so the domain's firewall cannot be walked around.
- Turn on Always Use HTTPS and the managed firewall rules.
- If you turn on bot protection, leave `/api/payments/razorpay` out of it, or payment messages may be blocked.
- Add an alert for the log line `security_refused`. Many in a short time means somebody is trying keys, codes or payments.
- Create the Turnstile key for this exact domain. Cloudflare's published test keys are refused on purpose.

# TWISEND Staff: 24/7 background push (setup)

Result: when a customer submits a booking, every active **admin** phone that enabled push gets a
notification within a few seconds, even with the app closed and the screen locked.

How it works: new row in `delivery_orders` → Database Webhook → Edge Function `notify-new-order` →
Google's push service (FCM) → your phone → the app's service worker shows the notification.

You do steps 1 to 6 once. About 20 minutes. Use your Supabase project **twisend prod**.

---

## 1. Generate your VAPID keys

You need [Node.js](https://nodejs.org) 18 or newer on any computer. Put `generate-vapid-keys.mjs` in a folder and run:

    node generate-vapid-keys.mjs

(Or, with internet: `npx web-push generate-vapid-keys`.) Copy the values somewhere private:

| Value | Where it goes |
|---|---|
| VAPID_PUBLIC_KEY | `index.html` **and** Supabase secrets. Safe to be public. |
| VAPID_PRIVATE_KEY | Supabase secrets **only**. Never in GitHub, never in `index.html`, never in a chat. |
| WEBHOOK_SECRET | Supabase secrets and the webhook header (step 4). |

Do not reuse keys from examples you find online. Make your own.

## 2. Create the table (SQL)

Supabase → **SQL Editor** → New query → paste all of `supabase/staff_push.sql` → **Run**.
You may see "policy … does not exist, skipping". That is normal on the first run.
You should now see `staff_push_subscriptions` in the Table Editor.

What it sets up: the table (`id`, `user_id`, `staff_name`, `endpoint`, `p256dh`, `auth`, `updated_at`; `user_id`
is added so each row belongs to a staff login), Row Level Security (a person can only read or delete their own
rows, nobody can write to it directly), and two functions the app calls: `staff_push_save` and `staff_push_remove`.
Both check the `staff` table like your other functions and only accept real push-service addresses.

## 3. Deploy the function and add secrets

**Dashboard way:** Edge Functions → **Deploy a new function** → **Via Editor** → name it exactly
`notify-new-order` → replace the sample code with all of `supabase/functions/notify-new-order/index.ts` → **Deploy**.
Then open the function's settings and **turn OFF "Verify JWT"**. (The webhook proves itself with `x-webhook-secret`,
and the app's test button sends the user's login, which the function checks itself.)

**CLI way** (if you use the Supabase CLI):

    supabase functions deploy notify-new-order --no-verify-jwt --project-ref gxcqhcykdrrasxhfzmaa

**Secrets** (Edge Functions → **Secrets**, or the CLI):

    supabase secrets set --project-ref gxcqhcykdrrasxhfzmaa \
      VAPID_PUBLIC_KEY="..." VAPID_PRIVATE_KEY="..." \
      VAPID_SUBJECT="mailto:you@yourdomain.com" WEBHOOK_SECRET="..."

`SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` already exist inside functions. Do not add them.

Optional secrets: `PUSH_ROLES` (default `admin`) and `PUSH_TTL` (seconds, default 21600).

## 4. Create the Database Webhook

Database → **Webhooks** → **Create a new hook** (enable Webhooks if asked):

| Field | Value |
|---|---|
| Name | `notify_new_order` |
| Table | `public.delivery_orders` |
| Events | **Insert** only |
| Type | Supabase Edge Functions |
| Edge Function | `notify-new-order`, method `POST` |
| Timeout | 5000 |
| HTTP Headers | keep `Content-Type: application/json`, **add** `x-webhook-secret` = your WEBHOOK_SECRET |

Use this **or** the SQL-trigger version at the bottom of `staff_push.sql`, never both (you would get two alerts).

## 5. Update the app on GitHub

1. Open `index.html`, find `var VAPID_PUBLIC_KEY="PASTE_YOUR_VAPID_PUBLIC_KEY_HERE";` and paste your **public** key.
2. Upload the new `index.html` and `sw.js` to your `twisend-staff` repo (Add file → Upload files → Commit).
   The cache version in `sw.js` is already bumped to `v2`.
3. Wait about a minute. On the phone, fully close the app and open it again.

## 6. Switch it on and test (on each phone)

1. Open the app, log in, tap **Enable notifications**, choose **Allow**.
2. The card must say **24/7 Background Push: ACTIVE**.
3. Tap **Send test push**, then lock the phone. The alert arrives after about 10 seconds.
4. Do one real test booking from the customer site with the app closed.

Repeat on every phone that should get alerts.

---

## Make Android reliable

- Long-press the app icon → App info → Notifications: make sure **New order** type notifications are on and set to
  *Urgent / make sound and pop on screen*.
- App info → Battery: set **Unrestricted** (on Tecno, Infinix, Xiaomi, Oppo, Samsung there is often also an
  "Auto-start" or "Sleeping apps" list: allow the app / remove it from sleeping apps).
- Do not swipe the app away from "Force stop". A force-stopped app receives nothing until you open it again.
- Turn Do Not Disturb off or allow this app.

## Who receives alerts

Admins only, by default. Riders can only see their own assigned orders in the app, so sending every new booking's
addresses to riders would show them more than the app does. To include other roles, set the secret
`PUSH_ROLES` to e.g. `admin,rider,staff`. Alerts when an order is *assigned* to a rider are not part of this setup.

If a phone is switched off, the alert waits up to 6 hours (`PUSH_TTL`) and arrives when it is back online.
Signing out removes that phone from the list. Expired devices (Google answers 404/410) are deleted automatically.

## Troubleshooting

| What you see | What to do |
|---|---|
| "not set up yet / VAPID public key is missing" | Step 5.1. The key must be 87 characters, no spaces. |
| "blocked" | Chrome ⋮ → Settings → Site settings → Notifications → allow this site. |
| "not supported here" | Use Chrome on Android. iPhone: Share → Add to Home Screen first (iOS 16.4+). |
| "database is not set up for push yet" | Run `staff_push.sql` (step 2). |
| Test says "function is not deployed" | Step 3, the name must be exactly `notify-new-order`. |
| Test says "server secrets are not set" | Step 3 secrets: all four must exist. Redeploy after changing them. |
| Test works, real bookings do not | Step 4: table, Insert, header name `x-webhook-secret`, same value as the secret. Check Edge Functions → `notify-new-order` → **Logs**. |
| Logs show push service answered **401/403** | The public key in `index.html` is not the pair of the private key in secrets. Fix one, upload, open the app and tap Enable again. |
| Logs show `devices: 0` | No admin phone has enabled push yet (step 6), or `PUSH_ROLES` excludes the role. |

To see whether the webhook fired: SQL Editor → `select * from net._http_response order by created desc limit 5;`

## Security notes

- The private key and WEBHOOK_SECRET live only in Supabase secrets. If either leaks, generate new ones, update the
  secrets and `index.html`, and have everyone tap Enable again.
- The function only POSTs to real push services (Google, Mozilla, Apple, Windows), and only accepts requests carrying
  the webhook secret or a signed-in active staff member's login (test button, own devices only).
- Notification text contains the tracking number, pickup, drop-off, item and price. It is encrypted on its way to
  the phone, but it will show on the lock screen. Turn on "Hide sensitive content" in Android if that matters.

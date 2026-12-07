# TWISEND Staff: Online / Offline shift (setup)

Do these three steps **in this order**. About 5 minutes.

## 1. Database: run `staff_online.sql`

Supabase (`twisend prod`) → **SQL Editor** → New query → paste all of `staff_online.sql` → **Run**.
(A notice like "trigger … does not exist, skipping" is normal the first time.)

Check it worked:

    select full_name, role, is_online, online_since from public.staff;

Everyone shows `is_online = false`. **Everyone starts offline, including you.** Nobody gets new-order alerts
until they tap **Go online** in the app. That is the point of the shift.

## 2. Edge Function: update `notify-new-order`

Edge Functions → `notify-new-order` → open the code editor → replace everything with `notify-new-order-index.ts`
→ **Deploy**. Your secrets stay as they are. Nothing else changes (same webhook, same secrets).

The only change: a new order now alerts staff who are **active + online + in `PUSH_ROLES`** (default `admin`).
If nobody is online, nothing is sent (the log says "no staff online: no push sent").

## 3. App: upload `index.html` and `sw.js`

Upload both to `buhefi/twisend-staff` (Add file → Upload files → Commit). `index.html` already has your public VAPID key,
and `sw.js` is now cache version `v3`. Wait about a minute, then fully close and reopen the app on the phone.

## First use on each phone

1. Log in. The top card says **You are OFFLINE**. Tap **Go online**.
2. Tap **Allow** when Android asks about notifications.
3. A checklist appears. Do the Android battery settings once (it is also under "Keep alerts reliable on Android").
4. The push card must say **24/7 Background Push: ACTIVE**.

## How it behaves

- **Online stays online.** Reloading, closing the app, restarting the phone, or an expired login never changes it.
  The app never asks you to switch back on. Only **Go offline** (it asks to confirm) or **Sign Out** switches you off.
- **Offline is silent.** No sound, banner, vibration or push. Orders still appear in the list.
- **Sign Out sets you offline** and removes that phone from the alert list. If there is no connection and it cannot,
  the app warns you before signing out anyway.
- **Your shift is per account, not per phone.** Every phone you are signed in on and registered for push will alert.
- **Deactivating a team member** (Team tab) forces them offline. Reactivating them does not turn alerts back on.
- **Send test push** ignores your shift (it is an explicit test to your own phones).
- **Nobody online = no alert.** Orders still arrive in the list. Remember to go online at the start of work and offline at the end.
- If you deploy the app before running the SQL, it shows "Shift status is not set up yet" and alerts keep working the old way.
  If you deploy the function before the SQL, it keeps alerting all admins (and logs a warning) instead of going silent.

## Test it

1. Everyone offline → create a booking from the customer site → **no** alert on any phone.
2. Go online on your phone, close the app, lock the screen → create a booking → alert within seconds.
3. Go offline → create a booking → no alert.

## If something is off

| What you see | What to do |
|---|---|
| "Shift status is not set up yet" | Step 1, then reload the app. |
| Warning under the shift card: "Background push is not active" | Look at the push card below it and follow its message (usually tap **Enable notifications**). |
| Online but no alert with the app closed | Android battery settings (checklist), then Edge Functions → `notify-new-order` → Logs. `devices: 0` means no online admin has push registered. |
| Logs say "no staff online" | Nobody has tapped **Go online** yet, or the role is not in `PUSH_ROLES`. |

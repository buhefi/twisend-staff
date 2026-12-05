# TWISEND Staff (PWA)

Staff, rider and admin dashboard. It lives in its own repository, separate from the customer site.

## Files (all go in the top level of the repo, no folders)
| File | Purpose |
|---|---|
| index.html | The app (splash, login, dashboard, alerts) |
| manifest.json | App name, colours, icons |
| sw.js | Service worker for this folder only |
| logo.png | Your logo, for the splash screen |
| icon-192.png, icon-512.png | App icons and header logo |
| icon-maskable-512.png | Android adaptive icon (extra margin) |
| apple-touch-icon.png | iPhone home screen icon |
| badge-96.png | Small white pin in the Android notification bar |
| README.md | These instructions |

## 1. Publish on GitHub Pages
1. On GitHub choose **New repository**. Name it `twisend-staff`. Do **not** name it `yourname.github.io`.
2. On a free GitHub account the repository must be **Public** to use Pages.
3. Unzip the download, then **Add file > Upload files**, select all the files and **Commit changes**.
4. **Settings > Pages > Source: Deploy from a branch**, branch `main`, folder `/ (root)`, **Save**.
5. After a minute or two open `https://YOURNAME.github.io/twisend-staff/`.

No database changes are needed. The app uses the same Supabase project and publishable key as before.
Never put a service_role or secret key in this repository.

## 2. Install on each staff phone
1. Open the link in **Chrome** (Android) and log in. Everyone has to log in once.
2. Tap **Install** at the top, or Chrome menu > **Install app / Add to Home screen**.
3. Open the installed app, tap **Test Sound**, then **Enable notifications** and **Allow**.
4. Turn the phone's **media volume** up.
5. In Android settings for Chrome / the app, set battery use to **Unrestricted** if the option is there.

iPhone: Safari > Share > Add to Home Screen. Notifications need iOS 16.4 or later and the installed app.

## 3. How alerts work
- The app checks every 20 seconds. The first list after opening is the starting point and does not ring.
- After that, any active order not seen before rings, vibrates, shows a banner and sends a notification
  (if allowed). For riders this means an order newly assigned to them.
- It does not depend on the customer sending the WhatsApp message.
- Searching or filtering does not hide new orders from the alert.
- **Mute** stops sound and vibration. The banner and notification still appear, silently.
- After reopening the app, tap anywhere once (or the yellow bar) so Android allows sound.

**Limits:** alerts need the app to be running. If it is closed, signed out or offline, nothing rings.
Android may slow down or pause it in the background or with the screen off. For dependable alerts keep
the app open on screen (for example on a dispatch phone on charge). Alerts while the app is closed
would need Web Push, which requires a server-side sender (such as a Supabase Edge Function).

## 4. Clean up the old staff page on the main site
Once the new app works:
1. Uninstall the old "TWISEND Staffs" app from phones.
2. In the **main** repo delete `staff-sw.js` and `staff-manifest.json`.
3. Replace the main repo's `staff.html` with this one line (change YOURNAME):

       <!doctype html><meta http-equiv="refresh" content="0;url=https://YOURNAME.github.io/twisend-staff/">

Do not delete icons or other files the customer site also uses.

## About separation
Two Pages sites on one account share the same web address origin (`YOURNAME.github.io`).
This app therefore uses its own service worker folder, its own cache names (`twisend-staff-app-...`)
and its own saved-login keys. It never deletes other caches.
The customer site's service worker should be equally polite: in its `activate` step it should delete
only caches with its own name prefix. For complete separation, give the staff app its own subdomain
(for example `staff.yourdomain.com`).

## Updating later
Upload the changed files, then change `VERSION = "v1"` in `sw.js` to `"v2"` (and so on).
Close and reopen the app.

# Bondhon Chat

> **Live app: [https://family-chat-mojahid-poribar.vercel.app](https://family-chat-mojahid-poribar.vercel.app)**
>
> This repository holds the source code only. The live chat app runs on
> Vercel at the link above, because the app needs its Next.js server APIs
> and Neon database to work - GitHub Pages only hosts static files, so the
> chat, calls and messages cannot run there.

Bondhon Chat is a private chat app for a small group (5-6 people): real-time
messages, voice messages, and 1-to-1 voice/video calls. Chat history is kept
forever - there is no auto-delete. The first account to register becomes the
Owner, who manages members from the built-in Management screen.

Live web app: https://family-chat-mojahid-poribar.vercel.app

## Features

- Group chat (Bondhon Group) and 1-to-1 personal chats, with a chat-list home
  screen and a back button in every chat
- Real-time messages with Seen (read receipt) ticks and typing indicator
- Voice messages (Opus/WebM, tap to retry if sending fails)
- 1-to-1 voice and video calls (WebRTC, falls back to audio-only if the
  camera is unavailable)
- Profile photos, online status, phone number on profile
- Android notifications via Capacitor LocalNotifications / PushNotifications
  (works while the app is in the background)
- Forgot Password: a member asks the Owner, the Owner resets the password in
  Management, and the member logs in to the same old account and changes it
  in Settings
- Settings: edit profile, change password, notifications, sound volume,
  chat history, logout
- Management (Owner only, at `/#management`): members, password resets,
  recovery requests, groups

## Tech stack

- Web: Next.js 15 (App Router) + React 19, served from `public/chat.html`
- API: Next.js route handlers in `app/api/` (messages, voice, call
  signalling, sync, auth, push, recovery, admin)
- Storage: Neon Postgres (free tier) - one key-value table, messages saved
  with compare-and-swap so concurrent sends never overwrite each other
- Android: Capacitor 7 (`capacitor/`), package `com.mojahid.familychat`
- Push (fully-closed app): Firebase Cloud Messaging, server code in
  `lib/push.js` (no extra dependency - hand-written RS256 JWT)

## Run the web app

```bash
npm install
npm run dev
```

Create a `.env.local` file (never commit it). Variables the code reads:

| Variable | Required | What it is |
| --- | --- | --- |
| `DATABASE_URL` | Yes | Neon Postgres connection string (pooled) |
| `POSTGRES_URL` | No | Fallback connection string if `DATABASE_URL` is not set |
| `FCM_SERVICE_ACCOUNT` | No | Firebase service-account JSON, as a single-line string. Only needed for push notifications when the app is fully closed (killed). Without it, background notifications still work and nothing else breaks. |

Deploy to Vercel with the same variables. The web app is the API the
Android app talks to (`API` base URL is set in `public/chat.html`).

## Build the Android app

```bash
cd capacitor
npm install
# copy the web files into the Capacitor web folder, then sync to Android
cp ../public/chat.html www/index.html
cp ../public/*.png www/
npx cap sync android
cd android
./gradlew assembleDebug
```

For FCM push notifications, put your `google-services.json` (Firebase
Console > Project Settings > Your apps > Android app `com.mojahid.familychat`)
in `capacitor/android/app/` before building. Never commit that file.

## Notes

- App icons and splash images are binary files, so they are not included in
  this repository's initial push. Copy `public/*.png` and the
  `capacitor/android/app/src/main/res/` drawable/mipmap images from the
  original project, or regenerate them with
  `npx @capacitor/assets generate`.
- The Gradle wrapper jar (`gradle-wrapper.jar`) is also not included; run
  `gradle wrapper` once, or download it from the Gradle distribution.
- No real user data (accounts, messages, photos) is in this repository -
  only code. User data lives in the Neon database.

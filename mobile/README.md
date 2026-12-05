# Honey mobile — Expo shell for iOS & Android

This is the store-installable wrapper. It loads your deployed Honey app in a
WebView **and** hands the web layer the phone's own speech engines, because
Android WebView and iOS WKWebView don't implement continuous `webkitSpeechRecognition`.

```
┌──────────────────── Honey app (Expo) ────────────────────┐
│  App.tsx   → setup screen (server URL) → WebView shell   │
│                                                          │
│  WebView (your Honey PWA)                                │
│    ├─ wake word listener  ──► window.__honeyNative ──┐   │
│    └─ spoken replies      ◄── speech shim          │   │
│                                                     ▼   │
│  src/bridge.ts → expo-speech-recognition + expo-speech   │
│                  expo-haptics                            │
└──────────────────────────────────────────────────────────┘
```

- **Voice is native.** Wake word, dictation and TTS use the device engines, so
  they work in the app on both platforms (including iOS, where Safari's
  `webkitSpeechRecognition` is unreliable).
- **Server address is configurable in-app.** First launch asks for your Honey
  Core URL and verifies `/api/health`. Change it later in
  Honey → Settings → Data & app → *Change server address*.
- **Android HTTP is allowed** (`usesCleartextTraffic`) so you can point it at a
  LAN box such as `http://192.168.1.20:3000`. Use HTTPS for anything public.
- **Morning briefing audio** plays inline (`allowsInlineMediaPlayback`), so the
  OpenJarvis TTS mp3 runs inside the HUD.

---

## 1. Prerequisites

```bash
npm i -g eas-cli
eas login                     # free Expo account
```

You need a deployed Honey (see the root README): `https://…` reachable from your phone.

---

## 2. Run it while developing

```bash
cd mobile
npm install
npx expo start
```

Scan the QR with Expo Go to check layout and typing. **Expo Go cannot use
`expo-speech-recognition`** — for real voice you need the dev build below.

### Dev build (native modules)

```bash
npx expo run:android          # local, needs Android Studio
# or
eas build --profile development -p android
```

Install the resulting APK, then `npx expo start --dev-client`.

---

## 3. Build an APK you can sideload today

```bash
eas build -p android --profile preview
```

EAS prints a download URL when it finishes. Open it on the phone, allow
"install unknown apps", done. This is a real APK signed with Expo's preview key —
not Play Store material, but perfect for personal use.

To bake in your server so the setup screen is skipped, set the URL before building:

```bash
EXPO_PUBLIC_HONEY_URL=https://honey.yourdomain.com eas build -p android --profile preview
```

---

## 4. Ship to the stores

**Google Play**

```bash
eas build -p android --profile production     # .aab
eas submit -p android --profile production    # internal track by default
```

`eas.json` expects `./play-service-account.json` (add it, it's git-ignored).
Change `android.package` in `app.json` before your first upload — it is permanent.

**Apple App Store**

```bash
eas build -p ios --profile production
eas submit -p ios --profile production
```

Requires an Apple Developer account ($99/yr). Set `ios.bundleIdentifier` first.
The microphone and speech-recognition strings are already in `app.json`; the
review team will ask why the app needs them — answer: wake-word voice assistant.

**One-time project link** (both stores):

```bash
eas init          # writes extra.eas.projectId
```

---

## 5. What you may want to change

| File | Field | Why |
| --- | --- | --- |
| `app.json` | `ios.bundleIdentifier`, `android.package` | Your reverse-DNS identity, permanent once published |
| `app.json` | icons in `assets/` | 1024² icon, adaptive foreground, splash |
| `app.json` | `android.permissions` | Only mic/vibrate/network are needed |
| `eas.json` | `submit.production.android.track` | `internal` → `alpha` → `production` |
| `src/SetupScreen.tsx` | placeholder URL | Anything you like |

---

## 6. Troubleshooting

| Symptom | Cause / fix |
| --- | --- |
| Setup says "Couldn't reach Honey" | Phone must reach the URL. LAN IPs need same Wi-Fi; public URLs need HTTPS. |
| Mic never prompts | Use the dev build / APK — Expo Go has no speech module. Check OS permissions. |
| `service-not-allowed` toast | No speech service on the device (rare; some AOSP builds). Install Google app / Speech Services. |
| Voice works but no spoken reply | Device TTS voice missing → Android Settings → Text-to-speech, install a voice. |
| Digest has no audio | OpenJarvis needs its TTS voice configured; the HUD will read the text instead. |
| White screen after update | Bump `android.versionCode` / `ios.buildNumber` and rebuild; or Retry on the error overlay. |
| Deep links open in browser | External links are intentionally handed to the system browser. |

---

## Files

```
App.tsx                stored server URL → Setup or Shell
src/SetupScreen.tsx    URL entry + health check
src/Shell.tsx          WebView, navigation guard, error overlay, back handling
src/bridge.ts          native speech/TTS/haptics ⇄ web messages
src/theme.ts           HUD palette
assets/                icons + splash (generated from the web artwork)
```

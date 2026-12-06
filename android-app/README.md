# Dr. Sakhi – Android app

A native Android app (Kotlin + Jetpack Compose) for the Dr. Sakhi backend. Same features as the web app:
sign in / create account, dashboard, patients, assessments, session plans, treatment plans
(with home exercises), appointments (book, confirm, complete, cancel), trash with restore,
AI assistant and account settings.

| | |
|---|---|
| Language / UI | Kotlin, Jetpack Compose, Material 3 |
| Networking | OkHttp + kotlinx.serialization, JWT bearer token |
| Min Android | 8.0 (API 26) |
| Package | `com.drsakhi.app` (debug build: `com.drsakhi.app.debug`, can sit next to the release app) |

## Which server does it use?

| Build | Server |
|---|---|
| Debug (`assembleDebug`, shows as "Dr. Sakhi (test)") | The test environment on AWS |
| Release (`assembleRelease`) | `DRSAKHI_API_URL` if set (Gradle property or environment variable), otherwise the test environment |

The sign-in screen and the Account tab also have **Server address**, so a phone can be pointed at
another server (for example production, or `http://10.0.2.2:8000` for a backend on your computer
when using the emulator) without a new build.

## Build and run

Open `android-app/` in Android Studio and press Run, or:

```bash
cd android-app
./gradlew assembleDebug        # app/build/outputs/apk/debug/app-debug.apk
./gradlew installDebug         # onto a connected phone
```

Needs JDK 17 or newer and the Android SDK (Android Studio installs both).

## Tests

| What | Command |
|---|---|
| Unit tests + Compose UI tests on the JVM (Robolectric) | `./gradlew testDebugUnitTest` |
| Lint | `./gradlew lintDebug` |
| Instrumented test on a phone or emulator | `./gradlew connectedDebugAndroidTest` |

All tests use an in-memory fake backend (`app/src/sharedTest`), so they never touch real data.
GitHub Actions runs all of them on every pull request, including the emulator test.

## Releasing (free)

Releases are signed APKs attached to a GitHub Release. Anyone with the link can download and
install it (Android asks to allow "install unknown apps" the first time). No Play Store fee.

One-time setup, in GitHub → Settings → Secrets and variables → Actions:

| Secret | Value |
|---|---|
| `ANDROID_KEYSTORE_BASE64` | the release keystore file, base64-encoded |
| `ANDROID_KEYSTORE_PASSWORD` | keystore password |
| `ANDROID_KEY_ALIAS` | key alias |
| `ANDROID_KEY_PASSWORD` | key password |

Optional repository **variable** `DRSAKHI_API_URL` sets the release build's server.

Keep a safe copy of the keystore and passwords outside GitHub. Every future update must be signed
with the same key, or phones will refuse to install it over the old version.

Then publish a release on GitHub (tag such as `android-v1.0.0`), or run the **Android release**
workflow from the Actions tab. The workflow runs the tests, builds `DrSakhi-<version>.apk` and
attaches it to the release.

### Google Play (optional, paid)

Publishing on Google Play needs a Google Play developer account, which costs a one-time
US$25. The same signed build works there; Play prefers an `.aab` (`./gradlew bundleRelease`).

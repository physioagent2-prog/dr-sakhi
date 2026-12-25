# Move Better — Android app

One screen: the clinic pages (`frontend/`, served at `/app/` by the backend) in a WebView. The app and
the website share **one** sign-in, sign-up, email verification and Google sign-in, so they always look
and behave the same. There is no separate native login screen.

- **Google sign-in**: Google blocks WebViews, so "Continue with Google" opens the browser
  (`/api/auth/google/start?client=android`). The server sends the user back as `movebetter://auth?token=…&refresh_token=…`;
  the app puts the refresh token in the WebView's cookie jar (`WebSession`) and reloads the page, which opens signed in.
- **Updates**: the first start of a new version clears the WebView cache, and the server marks pages `no-cache`,
  so an old login screen can never come back after installing an update.
- **Server**: set at build time with `DRSAKHI_API_URL` (release builds: the live server; local builds: the test server).

Build: `./gradlew testDebugUnitTest assembleDebug` (JDK 21, Android SDK 35).

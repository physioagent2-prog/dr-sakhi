package com.movebetter.physio

import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.mutableStateOf
import androidx.core.view.WindowCompat
import com.movebetter.physio.data.network.ApiConfig
import com.movebetter.physio.data.network.AuthReturn
import com.movebetter.physio.data.storage.WebSession
import com.movebetter.physio.ui.home.ClinicScreen
import com.movebetter.physio.ui.theme.MoveBetterTheme

/**
 * The app is one screen: the clinic pages in a WebView, the same pages as the website, so the app and the
 * web share one sign-in, sign-up, email verification and Google sign-in. There is no separate native login.
 */
class MainActivity : ComponentActivity() {

    /** The address the WebView should load next. Changing it reloads the page. */
    private val pageRequest = mutableStateOf(ApiConfig.CLINIC_APP_URL)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // Test builds only: lets the automated APK test drive the pages (never on in the release APK).
        if (BuildConfig.DEBUG) android.webkit.WebView.setWebContentsDebuggingEnabled(true)
        enableEdgeToEdge()
        WindowCompat.getInsetsController(window, window.decorView).apply {
            isAppearanceLightStatusBars = true
            isAppearanceLightNavigationBars = true
        }
        val freshInstall = AppUpdate.firstRunOfThisVersion(this)
        handleAuthRedirect(intent)
        setContent {
            MoveBetterTheme {
                ClinicScreen(
                    pageRequest = pageRequest.value,
                    clearOldCache = freshInstall,
                    onStartGoogleSignIn = ::startGoogleSignIn,
                    onSignedOut = { reloadClinic() }
                )
            }
        }
    }

    // The page keeps the sign-in in a cookie that is replaced on every refresh. Write it to disk whenever the
    // app leaves the screen, so swiping the app away never leaves an outdated sign-in behind ("session expired").
    override fun onPause() {
        super.onPause()
        android.webkit.CookieManager.getInstance().flush()
    }

    override fun onStop() {
        super.onStop()
        android.webkit.CookieManager.getInstance().flush()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handleAuthRedirect(intent)
    }

    /** Google blocks sign-in inside WebViews, so it runs in the browser and comes back as movebetter://auth. */
    private fun startGoogleSignIn() {
        try {
            startActivity(Intent(Intent.ACTION_VIEW, android.net.Uri.parse(ApiConfig.GOOGLE_START_URL)))
        } catch (_: android.content.ActivityNotFoundException) {
            pageRequest.value = AuthReturn.clinicUrl(
                ApiConfig.CLINIC_APP_URL, null,
                "No web browser found on this phone. Install or enable Chrome, then try Google sign-in again.",
                System.currentTimeMillis()
            )
        }
    }

    private fun handleAuthRedirect(intent: Intent?) {
        val uri = intent?.data ?: return
        if (uri.scheme != "movebetter" || uri.host != "auth") return
        val token = uri.getQueryParameter("token")
        val refresh = uri.getQueryParameter("refresh_token")
        if (!token.isNullOrBlank() && !refresh.isNullOrBlank()) WebSession.handOff(refresh)
        pageRequest.value = AuthReturn.clinicUrl(
            ApiConfig.CLINIC_APP_URL,
            token?.takeIf { !refresh.isNullOrBlank() },
            uri.getQueryParameter("error"),
            System.currentTimeMillis()
        )
        intent.data = null
    }

    private fun reloadClinic() {
        WebSession.clear()
        pageRequest.value = "${ApiConfig.CLINIC_APP_URL}?signedout=${System.currentTimeMillis()}"
    }
}

/** Remembers which app version ran last, so the first start after an update can drop old cached pages. */
object AppUpdate {
    fun firstRunOfThisVersion(context: android.content.Context): Boolean {
        val prefs = context.getSharedPreferences("app_update", android.content.Context.MODE_PRIVATE)
        val current = BuildConfig.VERSION_CODE
        val last = prefs.getInt("last_version_code", -1)
        if (last == current) return false
        prefs.edit().putInt("last_version_code", current).apply()
        // Older versions let a server address be typed in and kept it forever; always use the built-in one now.
        context.getSharedPreferences("clinic_server_prefs", android.content.Context.MODE_PRIVATE).edit().clear().apply()
        return true
    }
}

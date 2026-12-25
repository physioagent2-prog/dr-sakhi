package com.movebetter.physio.data.network

import com.movebetter.physio.BuildConfig

object ApiConfig {
    // Move Better backend, set at build time (DRSAKHI_API_URL). Release builds point at the live server.
    val SERVER_URL: String = BuildConfig.SERVER_URL.trimEnd('/')
    val BASE_URL: String = "$SERVER_URL/api"
    // The app's screens, the same pages the website shows: one sign-in for the app and the web.
    val CLINIC_APP_URL: String = "$SERVER_URL/app/"
    val GOOGLE_START_URL: String = "$BASE_URL/auth/google/start?client=android"
}

/** Where the clinic screens go after Google sign-in returns to the app (movebetter://auth?...). */
object AuthReturn {
    /**
     * Success: the sign-in is already in the cookie jar (see WebSession), so reload the page and it opens signed in.
     * Failure: reload the sign-in page with the reason. A query string that changes every time forces a real reload
     * even when the WebView is already showing the sign-in page.
     */
    fun clinicUrl(base: String, token: String?, error: String?, nonce: Long): String {
        val sep = if (base.contains('?')) "&" else "?"
        if (!token.isNullOrBlank()) return "$base${sep}signin=$nonce"
        val why = error?.trim()?.takeIf { it.isNotEmpty() } ?: "Google sign-in was cancelled."
        return "$base${sep}signin=$nonce#sso_error=${java.net.URLEncoder.encode(why, "UTF-8").replace("+", "%20")}"
    }
}

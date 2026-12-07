package com.movebetter.physio.data.storage

import android.webkit.CookieManager
import com.movebetter.physio.data.network.ApiConfig

/**
 * The sign-in is kept as one refresh token in the WebView's cookie jar (HttpOnly, Secure, SameSite=Strict),
 * exactly like a browser. Native sign-in puts it there; from then on the clinic screens (WebView) refresh
 * and rotate it themselves, so the app stays signed in across restarts without asking for the password.
 * Only one side uses the token at a time, so rotation never trips the server's reuse detection.
 */
object WebSession {
    private const val COOKIE = "drsakhi_rt"
    private const val MAX_AGE_SECONDS = 30 * 24 * 60 * 60

    // Secure everywhere real; only a local test server (http) needs the cookie without it.
    private val secure: String get() = if (ApiConfig.SERVER_URL.startsWith("https://")) "; Secure" else ""

    private fun cookies(): CookieManager = CookieManager.getInstance().apply { setAcceptCookie(true) }

    /** Hand a fresh refresh token to the WebView. */
    fun handOff(refreshToken: String) {
        if (refreshToken.isBlank()) return
        val value = "$COOKIE=$refreshToken; Path=/api/auth; Max-Age=$MAX_AGE_SECONDS$secure; HttpOnly; SameSite=Strict"
        cookies().setCookie(ApiConfig.SERVER_URL, value)
        cookies().flush()
    }

    /** The current refresh token, if the WebView still holds one. */
    fun refreshToken(): String? {
        val all = cookies().getCookie("${ApiConfig.SERVER_URL}/api/auth/refresh") ?: return null
        return all.split(";").map { it.trim() }
            .firstOrNull { it.startsWith("$COOKIE=") }
            ?.substringAfter("=")
            ?.takeIf { it.isNotBlank() }
    }

    fun hasSession(): Boolean = refreshToken() != null

    fun clear() {
        cookies().setCookie(ApiConfig.SERVER_URL, "$COOKIE=; Path=/api/auth; Max-Age=0$secure; HttpOnly; SameSite=Strict")
        cookies().flush()
    }
}

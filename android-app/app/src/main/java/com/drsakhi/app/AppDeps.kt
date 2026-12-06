package com.drsakhi.app

import android.content.Context
import androidx.compose.runtime.staticCompositionLocalOf
import com.drsakhi.app.data.ClinicApi
import com.drsakhi.app.data.HttpClinicApi
import com.drsakhi.app.data.PrefsSessionStorage
import com.drsakhi.app.data.SessionManager
import okhttp3.OkHttpClient
import java.util.concurrent.TimeUnit

/** The app's shared objects. Tests build one with a fake [ClinicApi]. */
class AppDeps(val api: ClinicApi, val session: SessionManager) {
    companion object {
        fun create(context: Context): AppDeps {
            val session = SessionManager(PrefsSessionStorage(context), BuildConfig.API_BASE_URL)
            val client = OkHttpClient.Builder()
                .connectTimeout(20, TimeUnit.SECONDS)
                // The server can take a few seconds to wake up, and AI answers take longer.
                .readTimeout(60, TimeUnit.SECONDS)
                .build()
            val api = HttpClinicApi(
                client = client,
                baseUrl = { session.serverUrl },
                token = { session.token },
                onUnauthorized = { session.signOut() },
            )
            return AppDeps(api, session)
        }
    }
}

val LocalDeps = staticCompositionLocalOf<AppDeps> { error("AppDeps not provided") }

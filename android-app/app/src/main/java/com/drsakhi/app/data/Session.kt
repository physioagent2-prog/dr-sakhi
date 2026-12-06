package com.drsakhi.app.data

import android.content.Context
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/** Where the sign-in token, the signed-in user and the chosen server are kept. */
interface SessionStorage {
    var token: String?
    var userJson: String?
    var serverUrl: String?
}

/** Private app storage. Backups are turned off in the manifest, so it never leaves the phone. */
class PrefsSessionStorage(context: Context) : SessionStorage {
    private val prefs = context.getSharedPreferences("drsakhi.session", Context.MODE_PRIVATE)

    override var token: String?
        get() = prefs.getString("token", null)
        set(value) = prefs.edit().putString("token", value).apply()
    override var userJson: String?
        get() = prefs.getString("user", null)
        set(value) = prefs.edit().putString("user", value).apply()
    override var serverUrl: String?
        get() = prefs.getString("server_url", null)
        set(value) = prefs.edit().putString("server_url", value).apply()
}

class InMemorySessionStorage(
    override var token: String? = null,
    override var userJson: String? = null,
    override var serverUrl: String? = null,
) : SessionStorage

/** Holds who is signed in. The UI shows the sign-in screen whenever [user] is null. */
class SessionManager(private val storage: SessionStorage, val defaultServerUrl: String) {
    private val _user = MutableStateFlow(
        if (storage.token == null) null
        else storage.userJson?.let { runCatching { AppJson.decodeFromString<User>(it) }.getOrNull() },
    )
    val user: StateFlow<User?> = _user.asStateFlow()

    val token: String? get() = storage.token

    val serverUrl: String get() = storage.serverUrl?.takeIf { it.isNotBlank() } ?: defaultServerUrl

    val usingDefaultServer: Boolean get() = storage.serverUrl.isNullOrBlank()

    /** Pass null or blank to go back to the built-in server. */
    fun setServerUrl(url: String?) {
        storage.serverUrl = url?.trim()?.trimEnd('/')?.takeIf { it.isNotBlank() && it != defaultServerUrl }
    }

    fun signIn(response: TokenResponse) {
        storage.token = response.accessToken
        updateUser(response.user)
    }

    fun updateUser(user: User) {
        storage.userJson = AppJson.encodeToString(User.serializer(), user)
        if (storage.token != null) _user.value = user
    }

    fun signOut() {
        storage.token = null
        storage.userJson = null
        _user.value = null
    }
}

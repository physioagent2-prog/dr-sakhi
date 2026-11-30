package com.movebetter.physio.data.storage

import android.content.Context
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey

data class StoredUserSession(
    val token: String,
    val uid: String,
    val email: String,
    val fullName: String,
    val role: String
)

class SessionStore(context: Context) {
    private val key = MasterKey.Builder(context)
        .setKeyScheme(MasterKey.KeyScheme.AES256_GCM)
        .build()

    private val prefs = EncryptedSharedPreferences.create(
        context,
        "secure_movebetter_session",
        key,
        EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
        EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM
    )

    fun read(): StoredUserSession? {
        val token = prefs.getString("token", null) ?: return null
        val uid = prefs.getString("uid", "") ?: ""
        val email = prefs.getString("email", "") ?: ""
        val name = prefs.getString("name", "") ?: ""
        val role = prefs.getString("role", "Admin") ?: "Admin"
        return StoredUserSession(token, uid, email, name, role)
    }

    fun save(token: String, uid: String, email: String, fullName: String, role: String) {
        prefs.edit()
            .putString("token", token)
            .putString("uid", uid)
            .putString("email", email)
            .putString("name", fullName)
            .putString("role", role)
            .apply()
    }

    fun clear() {
        prefs.edit().clear().apply()
    }
}

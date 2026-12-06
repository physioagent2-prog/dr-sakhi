package com.movebetter.physio.data.repository

import android.app.Activity
import com.movebetter.physio.data.network.ApiException
import com.movebetter.physio.data.network.AuthApiClient
import com.movebetter.physio.data.network.AuthOutcome
import com.movebetter.physio.data.network.LoginResponse
import com.movebetter.physio.data.storage.SessionStore
import com.movebetter.physio.data.storage.StoredUserSession

data class UserProfile(
    val uid: String,
    val email: String,
    val fullName: String,
    val phone: String = "",
    val clinicName: String = "",
    val role: String = "Admin"
)

sealed class AuthResult {
    data class Success(val user: UserProfile) : AuthResult()
    data class VerificationRequired(val email: String, val message: String) : AuthResult()
    data class Failure(val message: String) : AuthResult()
}

interface AuthGateway {
    suspend fun login(email: String, password: String): AuthResult
    suspend fun signup(
        fullName: String,
        phone: String,
        clinicName: String,
        email: String,
        password: String
    ): AuthResult
    suspend fun signInWithGoogleActivity(activity: Activity): AuthResult
    suspend fun resendVerificationEmail(email: String, password: String): Result<String>
    suspend fun forgotPassword(email: String): Result<String>
    suspend fun restoreSession(): UserProfile?
    fun getCachedSession(): StoredUserSession?
    fun logout()
}

/** Sign-in against the Dr. Sakhi v1 backend (email + password, JWT). */
class MoveBetterAuthRepository(
    private val sessionStore: SessionStore,
    private val apiClient: AuthApiClient = AuthApiClient()
) : AuthGateway {

    private fun saveSession(res: LoginResponse, clinicName: String = ""): UserProfile {
        val u = res.user
        sessionStore.save(
            token = res.accessToken,
            uid = u.id,
            email = u.email,
            fullName = u.fullName,
            role = u.role
        )
        return UserProfile(
            uid = u.id,
            email = u.email,
            fullName = u.fullName,
            phone = u.phone,
            clinicName = clinicName,
            role = u.role
        )
    }

    private fun toResult(outcome: Result<AuthOutcome>, clinicName: String = "", fallback: String): AuthResult =
        outcome.fold(
            onSuccess = {
                when (it) {
                    is AuthOutcome.SignedIn -> AuthResult.Success(saveSession(it.response, clinicName))
                    is AuthOutcome.VerifyEmail -> AuthResult.VerificationRequired(it.email, it.message)
                }
            },
            onFailure = { AuthResult.Failure(it.message ?: fallback) }
        )

    override suspend fun signup(
        fullName: String,
        phone: String,
        clinicName: String,
        email: String,
        password: String
    ): AuthResult = toResult(
        apiClient.signup(email, password, fullName, phone, clinicName),
        clinicName = clinicName.trim(),
        fallback = "Registration failed"
    )

    override suspend fun login(email: String, password: String): AuthResult =
        toResult(apiClient.login(email, password), fallback = "Authentication failed")

    override suspend fun signInWithGoogleActivity(activity: Activity): AuthResult =
        AuthResult.Failure("Google Sign-In is coming soon. Please sign in with email and password.")

    override suspend fun resendVerificationEmail(email: String, password: String): Result<String> =
        apiClient.resendVerification(email)

    override suspend fun forgotPassword(email: String): Result<String> =
        apiClient.forgotPassword(email)

    override suspend fun restoreSession(): UserProfile? {
        val stored = sessionStore.read() ?: return null
        if (stored.token.isBlank()) return null
        val me = apiClient.me(stored.token)
        me.onSuccess { u ->
            return UserProfile(uid = u.id, email = u.email, fullName = u.fullName, phone = u.phone, role = u.role)
        }
        val err = me.exceptionOrNull()
        if (err is ApiException && err.status == 401) {
            sessionStore.clear() // expired: sign in again
            return null
        }
        // Offline: keep the cached session; the app screens show their own connection error.
        return UserProfile(uid = stored.uid, email = stored.email, fullName = stored.fullName, role = stored.role)
    }

    override fun getCachedSession(): StoredUserSession? = sessionStore.read()

    override fun logout() {
        sessionStore.clear()
    }
}

package com.movebetter.physio.data.repository

import android.app.Activity
import android.content.Intent
import android.net.Uri
import com.movebetter.physio.data.network.ApiConfig
import com.movebetter.physio.data.network.ApiException
import com.movebetter.physio.data.network.AuthApiClient
import com.movebetter.physio.data.network.AuthOutcome
import com.movebetter.physio.data.network.LoginResponse
import com.movebetter.physio.data.storage.SessionStore
import com.movebetter.physio.data.storage.WebSession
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
    data class VerificationRequired(val email: String, val message: String, val pendingToken: String = "") : AuthResult()
    /** [code] is the server's reason, e.g. "bad_email" when the address can't receive mail. */
    data class Failure(val message: String, val code: String = "", val status: Int = -1) : AuthResult()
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
    /** Opens Google sign-in in the browser. The result comes back to MainActivity as movebetter://auth. */
    fun startGoogleSignIn(activity: Activity)
    suspend fun finishGoogleSignIn(token: String?, error: String?, refreshToken: String? = null): AuthResult
    suspend fun resendVerificationEmail(email: String): Result<String>
    suspend fun verificationStatus(pendingToken: String): Result<Boolean>
    suspend fun forgotPassword(email: String): Result<String>
    suspend fun restoreSession(): UserProfile?
    /** True when the last restoreSession found a saved sign-in that had expired. */
    val sessionExpired: Boolean
    fun getCachedSession(): StoredUserSession?
    suspend fun logout()
}

/** Sign-in against the Dr. Sakhi v1 backend (email + password, JWT). */
class MoveBetterAuthRepository(
    private val sessionStore: SessionStore,
    private val apiClient: AuthApiClient = AuthApiClient()
) : AuthGateway {

    private fun saveSession(res: LoginResponse, clinicName: String = ""): UserProfile {
        val u = res.user
        WebSession.handOff(res.refreshToken)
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
            clinicName = clinicName.ifBlank { u.clinicName },
            role = u.role
        )
    }

    private fun toResult(outcome: Result<AuthOutcome>, clinicName: String = "", fallback: String): AuthResult =
        outcome.fold(
            onSuccess = {
                when (it) {
                    is AuthOutcome.SignedIn -> AuthResult.Success(saveSession(it.response, clinicName))
                    is AuthOutcome.VerifyEmail -> AuthResult.VerificationRequired(it.email, it.message, it.pendingToken)
                }
            },
            onFailure = {
                val api = it as? ApiException
                AuthResult.Failure(it.message ?: fallback, api?.code.orEmpty(), api?.status ?: 0)
            }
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

    override fun startGoogleSignIn(activity: Activity) {
        val url = Uri.parse("${ApiConfig.BASE_URL}/auth/google/start?client=android")
        activity.startActivity(Intent(Intent.ACTION_VIEW, url))
    }

    override suspend fun finishGoogleSignIn(token: String?, error: String?, refreshToken: String?): AuthResult {
        if (token.isNullOrBlank()) return AuthResult.Failure(error?.ifBlank { null } ?: "Google Sign-In was cancelled.")
        return apiClient.me(token).fold(
            onSuccess = { u ->
                AuthResult.Success(saveSession(LoginResponse(accessToken = token, expiresIn = 0, user = u,
                    refreshToken = refreshToken.orEmpty())))
            },
            onFailure = { AuthResult.Failure(it.message ?: "Google Sign-In failed") }
        )
    }

    override suspend fun resendVerificationEmail(email: String): Result<String> =
        apiClient.resendVerification(email)

    override suspend fun verificationStatus(pendingToken: String): Result<Boolean> =
        apiClient.verificationStatus(pendingToken)

    override suspend fun forgotPassword(email: String): Result<String> =
        apiClient.forgotPassword(email)

    override var sessionExpired: Boolean = false
        private set

    override suspend fun restoreSession(): UserProfile? {
        sessionExpired = false
        val stored = sessionStore.read() ?: return null
        // The sign-in lives in the WebView's cookie (it refreshes itself there). No cookie = signed out or
        // a sign-in from before this version: ask for the password once.
        if (!WebSession.hasSession()) {
            sessionStore.clear()
            sessionExpired = true
            return null
        }
        // No network call here: the clinic screens restore the session (or show the sign-in page) themselves,
        // which also works offline.
        return UserProfile(uid = stored.uid, email = stored.email, fullName = stored.fullName, role = stored.role)
    }

    override fun getCachedSession(): StoredUserSession? = sessionStore.read()

    override suspend fun logout() {
        WebSession.refreshToken()?.let { apiClient.logout(it) }
        WebSession.clear()
        sessionStore.clear()
    }
}

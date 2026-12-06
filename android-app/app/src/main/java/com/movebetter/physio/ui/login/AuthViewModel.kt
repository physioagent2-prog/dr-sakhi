package com.movebetter.physio.ui.login

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.movebetter.physio.data.network.ApiException
import com.movebetter.physio.data.repository.AuthGateway
import com.movebetter.physio.data.repository.AuthResult
import com.movebetter.physio.ui.login.ErrorMessages.Page
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

/** Which page of the sign-in flow is showing. */
enum class AuthScreen { SignIn, SignUp, VerifyWait, ForgotChoose, ForgotEmail, ForgotSent }

data class AuthUiState(
    val loading: Boolean = true,
    val busy: Boolean = false,
    val authenticated: Boolean = false,
    val screen: AuthScreen = AuthScreen.SignIn,
    val fullName: String = "",
    val clinicName: String = "",
    val email: String = "",
    // Waiting for the emailed verify link to be clicked.
    val pendingEmail: String = "",
    val pendingToken: String = "",
    val verifiedDone: Boolean = false,
    // Sign in page: email filled in and shown green after verification.
    val prefillEmail: String = "",
    val emailVerified: Boolean = false,
    // Sign in page: the account exists but the link was never clicked.
    val unverified: Boolean = false,
    // Server's verdict on the email (red under the field), with links to Log in / Forgot password / Resend.
    val emailError: String? = null,
    val emailAction: EmailAction = EmailAction.None,
    // Server's verdict on the password (e.g. too weak).
    val passwordError: String? = null,
    // Top banner: red for errors, blue for info.
    val error: String? = null,
    val notice: String? = null,
    // One-time success message shown as a toast.
    val toast: String? = null
)

/** Extra links shown under the sign-up email field. */
enum class EmailAction { None, Exists, Unverified }

class AuthViewModel(
    private val repository: AuthGateway
) : ViewModel() {

    private val _state = MutableStateFlow(AuthUiState())
    val state: StateFlow<AuthUiState> = _state.asStateFlow()

    private var pollJob: Job? = null

    init {
        restoreSession()
    }

    private fun update(block: (AuthUiState) -> AuthUiState) {
        _state.value = block(_state.value)
    }

    private fun signedIn(user: com.movebetter.physio.data.repository.UserProfile) {
        pollJob?.cancel()
        _state.value = AuthUiState(
            loading = false,
            authenticated = true,
            fullName = user.fullName,
            clinicName = user.clinicName,
            email = user.email
        )
    }

    private fun restoreSession() {
        viewModelScope.launch {
            val user = repository.restoreSession()
            if (_state.value.authenticated) return@launch // Google sign-in finished first
            if (user != null) signedIn(user)
            else update {
                it.copy(loading = false, error = if (repository.sessionExpired) ErrorMessages.codes["session_expired"] else null)
            }
        }
    }

    fun showScreen(screen: AuthScreen) {
        if (screen != AuthScreen.VerifyWait) pollJob?.cancel()
        update {
            it.copy(
                screen = screen, busy = false, error = null, notice = null, emailError = null,
                emailAction = EmailAction.None, passwordError = null,
                unverified = if (screen == AuthScreen.SignIn) it.unverified else false
            )
        }
    }

    fun signInWithEmail(email: String, password: String) {
        val cleanEmail = email.trim()
        if (AuthValidation.email(cleanEmail) != null || AuthValidation.loginPassword(password) != null) return
        update { it.copy(busy = true, error = null, notice = null, emailError = null, unverified = false) }
        viewModelScope.launch {
            when (val res = repository.login(cleanEmail, password)) {
                is AuthResult.Success -> {
                    signedIn(res.user)
                    update { it.copy(toast = ErrorMessages.Success.LOGIN) }
                }
                is AuthResult.VerificationRequired -> update {
                    it.copy(
                        busy = false, unverified = true, emailVerified = false,
                        error = ErrorMessages.codes["email_not_verified"]
                    )
                }
                // The same message whether the email or the password was wrong.
                is AuthResult.Failure -> update {
                    it.copy(busy = false, error = ErrorMessages.forError(res.code, res.status, Page.Login))
                }
            }
        }
    }

    fun signUpWithEmail(
        fullName: String,
        phone: String,
        clinicName: String,
        email: String,
        password: String,
        confirm: String
    ) {
        val cleanEmail = email.trim()
        val invalid = listOf(
            AuthValidation.fullName(fullName), AuthValidation.phone(phone), AuthValidation.clinic(clinicName),
            AuthValidation.email(cleanEmail, signUp = true), AuthValidation.newPassword(password),
            AuthValidation.confirm(password, confirm)
        ).any { it != null }
        if (invalid) return
        if (!PasswordRules.allMet(password, confirm)) {
            update { it.copy(passwordError = ErrorMessages.Field.PASSWORD_WEAK) }
            return
        }

        update {
            it.copy(busy = true, error = null, notice = null, emailError = null, emailAction = EmailAction.None,
                passwordError = null)
        }
        viewModelScope.launch {
            when (val res = repository.signup(fullName.trim(), phone.trim(), clinicName.trim(), cleanEmail, password)) {
                is AuthResult.Success -> signedIn(res.user)
                is AuthResult.VerificationRequired -> {
                    startVerificationWait(res.email, res.pendingToken)
                    update { it.copy(toast = ErrorMessages.Success.signup(res.email)) }
                }
                is AuthResult.Failure -> update {
                    val text = ErrorMessages.forError(res.code, res.status, Page.SignUp)
                    when (res.code) {
                        "email_invalid" -> it.copy(busy = false, emailError = text)
                        "account_exists" -> it.copy(busy = false, emailError = text, emailAction = EmailAction.Exists)
                        "account_unverified" -> it.copy(busy = false, emailError = text, emailAction = EmailAction.Unverified)
                        "password_weak", "password_spaces" -> it.copy(busy = false, passwordError = text)
                        else -> it.copy(busy = false, error = text)
                    }
                }
            }
        }
    }

    /** Waiting page: polls every 3 seconds until the link is clicked, then moves to Sign In. */
    private fun startVerificationWait(email: String, pendingToken: String) {
        pollJob?.cancel()
        update {
            it.copy(
                busy = false, screen = AuthScreen.VerifyWait, pendingEmail = email, pendingToken = pendingToken,
                verifiedDone = false, error = null, notice = null
            )
        }
        if (pendingToken.isBlank()) return
        pollJob = viewModelScope.launch {
            val started = System.currentTimeMillis()
            while (System.currentTimeMillis() - started < POLL_LIMIT_MS) {
                delay(POLL_EVERY_MS)
                val res = repository.verificationStatus(pendingToken)
                val err = res.exceptionOrNull()
                if (err is ApiException && err.code == "verify_link_invalid") {
                    update { it.copy(error = ErrorMessages.codes["verify_link_invalid"]) }
                    return@launch
                }
                if (res.getOrNull() == true) {
                    update { it.copy(verifiedDone = true) }
                    delay(1_800)
                    update {
                        it.copy(
                            screen = AuthScreen.SignIn, prefillEmail = email, emailVerified = true,
                            unverified = false, error = null, toast = ErrorMessages.Success.VERIFIED
                        )
                    }
                    return@launch
                }
            }
            update { it.copy(notice = "Still waiting. After clicking the link, go to Sign In.") }
        }
    }

    fun resendVerification(email: String, page: Page = Page.SignUp) {
        val cleanEmail = email.trim()
        if (AuthValidation.email(cleanEmail) != null) {
            update { it.copy(emailError = AuthValidation.email(cleanEmail)) }
            return
        }
        update { it.copy(busy = true, error = null, notice = null) }
        viewModelScope.launch {
            repository.resendVerificationEmail(cleanEmail).fold(
                onSuccess = { update { it.copy(busy = false, toast = ErrorMessages.Success.RESEND) } },
                onFailure = { err -> update { it.copy(busy = false, error = failureText(err, page)) } }
            )
        }
    }

    fun sendPasswordReset(email: String) {
        val cleanEmail = email.trim()
        if (AuthValidation.email(cleanEmail) != null) return
        update { it.copy(busy = true, error = null, notice = null, emailError = null, pendingEmail = cleanEmail) }
        viewModelScope.launch {
            repository.forgotPassword(cleanEmail).fold(
                // Always the same message, whether or not the account exists.
                onSuccess = {
                    update {
                        it.copy(busy = false, screen = AuthScreen.ForgotSent, notice = ErrorMessages.Success.FORGOT_SENT)
                    }
                },
                onFailure = { err -> update { it.copy(busy = false, error = failureText(err, Page.Forgot)) } }
            )
        }
    }

    fun phoneResetTapped() {
        update { it.copy(error = null, notice = ErrorMessages.Success.PHONE_SOON) }
    }

    fun toastShown() {
        update { it.copy(toast = null) }
    }

    private fun failureText(err: Throwable, page: Page): String {
        val api = err as? ApiException
        return ErrorMessages.forError(api?.code.orEmpty(), api?.status ?: 0, page)
    }

    fun signInWithGoogle(activity: android.app.Activity) {
        update { it.copy(busy = false, error = null, notice = null) }
        try {
            repository.startGoogleSignIn(activity)
        } catch (e: Exception) {
            update { it.copy(error = "Unable to start Google Sign-In.") }
        }
    }

    /** Called when the browser returns to the app (movebetter://auth?token=… or ?error=…). */
    fun finishGoogleSignIn(token: String?, error: String?, refreshToken: String? = null) {
        update { it.copy(busy = true, error = null, notice = null) }
        viewModelScope.launch {
            when (val res = repository.finishGoogleSignIn(token, error, refreshToken)) {
                is AuthResult.Success -> signedIn(res.user)
                is AuthResult.VerificationRequired -> update { it.copy(busy = false, notice = res.message) }
                is AuthResult.Failure -> update {
                    it.copy(loading = false, busy = false, error = ErrorMessages.forError(res.code, res.status, Page.Login))
                }
            }
        }
    }

    fun setError(message: String) {
        update { it.copy(busy = false, error = message) }
    }

    fun logout() {
        pollJob?.cancel()
        _state.value = AuthUiState(loading = false, authenticated = false)
        viewModelScope.launch { repository.logout() }
    }

    /** Typing clears old messages. The green "verified" email stays until the email is changed. */
    fun clearMessages() {
        val s = _state.value
        if (s.error != null || s.notice != null || s.emailError != null || s.passwordError != null) {
            _state.value = s.copy(error = null, notice = null, emailError = null, emailAction = EmailAction.None,
                passwordError = null)
        }
    }

    fun emailEdited() {
        clearMessages()
        if (_state.value.emailVerified || _state.value.unverified) {
            update { it.copy(emailVerified = false, unverified = false) }
        }
    }

    companion object {
        private const val POLL_EVERY_MS = 3_000L
        private const val POLL_LIMIT_MS = 30 * 60 * 1_000L
    }
}

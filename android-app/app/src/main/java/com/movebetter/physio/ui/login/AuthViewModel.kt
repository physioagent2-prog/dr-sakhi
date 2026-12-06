package com.movebetter.physio.ui.login

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.movebetter.physio.data.network.ApiException
import com.movebetter.physio.data.repository.AuthGateway
import com.movebetter.physio.data.repository.AuthResult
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
    // Red message under the email field ("Please fill a correct email ID.").
    val emailError: String? = null,
    val error: String? = null,
    val notice: String? = null
)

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
            if (user != null) signedIn(user) else update { it.copy(loading = false) }
        }
    }

    fun showScreen(screen: AuthScreen) {
        if (screen != AuthScreen.VerifyWait) pollJob?.cancel()
        update {
            it.copy(
                screen = screen, busy = false, error = null, notice = null, emailError = null,
                unverified = if (screen == AuthScreen.SignIn) it.unverified else false
            )
        }
    }

    fun signInWithEmail(email: String, password: String) {
        val cleanEmail = email.trim()
        if (cleanEmail.isBlank() || password.isBlank()) {
            update { it.copy(error = "Please enter both email and password.", notice = null) }
            return
        }
        update { it.copy(busy = true, error = null, notice = null, emailError = null, unverified = false) }
        viewModelScope.launch {
            when (val res = repository.login(cleanEmail, password)) {
                is AuthResult.Success -> signedIn(res.user)
                is AuthResult.VerificationRequired -> update {
                    it.copy(busy = false, unverified = true, emailVerified = false, error = "Please verify your email first")
                }
                is AuthResult.Failure -> update { it.copy(busy = false, error = res.message) }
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
        val cleanName = fullName.trim()
        val cleanPhone = phone.trim()
        val cleanClinic = clinicName.trim()
        val cleanEmail = email.trim()

        val problem = when {
            cleanName.length < 2 -> "Please enter your full name."
            cleanPhone.length < 8 -> "Please enter a valid phone number."
            cleanClinic.length < 2 -> "Please enter your clinic name."
            !PasswordRules.allMet(password, confirm) -> "Your password doesn't meet all the rules yet."
            else -> null
        }
        if (!EMAIL_SHAPE.matches(cleanEmail)) {
            update { it.copy(emailError = BAD_EMAIL, error = null, notice = null) }
            return
        }
        if (problem != null) {
            update { it.copy(error = problem, notice = null) }
            return
        }

        update { it.copy(busy = true, error = null, notice = null, emailError = null) }
        viewModelScope.launch {
            when (val res = repository.signup(cleanName, cleanPhone, cleanClinic, cleanEmail, password)) {
                is AuthResult.Success -> signedIn(res.user)
                is AuthResult.VerificationRequired -> startVerificationWait(res.email, res.pendingToken)
                is AuthResult.Failure -> update {
                    if (res.code == "bad_email") it.copy(busy = false, emailError = res.message.ifBlank { BAD_EMAIL })
                    else it.copy(busy = false, error = res.message)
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
                if (err is ApiException && err.status == 400) {
                    update { it.copy(error = err.message) }
                    return@launch
                }
                if (res.getOrNull() == true) {
                    update { it.copy(verifiedDone = true) }
                    delay(1_800)
                    update {
                        it.copy(
                            screen = AuthScreen.SignIn, prefillEmail = email, emailVerified = true,
                            unverified = false, error = null, notice = "Email verified. Sign in to continue."
                        )
                    }
                    return@launch
                }
            }
            update { it.copy(notice = "Still waiting. After clicking the link, go to Sign In.") }
        }
    }

    fun resendVerification(email: String) {
        val cleanEmail = email.trim()
        if (cleanEmail.isBlank()) {
            update { it.copy(emailError = "Enter your email to resend the verify link.") }
            return
        }
        update { it.copy(busy = true, error = null, notice = null) }
        viewModelScope.launch {
            repository.resendVerificationEmail(cleanEmail).fold(
                onSuccess = { msg -> update { it.copy(busy = false, notice = msg) } },
                onFailure = { err -> update { it.copy(busy = false, error = err.message) } }
            )
        }
    }

    fun sendPasswordReset(email: String) {
        val cleanEmail = email.trim()
        if (!EMAIL_SHAPE.matches(cleanEmail)) {
            update { it.copy(emailError = BAD_EMAIL, notice = null) }
            return
        }
        update { it.copy(busy = true, error = null, notice = null, emailError = null, pendingEmail = cleanEmail) }
        viewModelScope.launch {
            repository.forgotPassword(cleanEmail).fold(
                onSuccess = { msg -> update { it.copy(busy = false, screen = AuthScreen.ForgotSent, notice = msg) } },
                onFailure = { err -> update { it.copy(busy = false, error = err.message) } }
            )
        }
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
    fun finishGoogleSignIn(token: String?, error: String?) {
        update { it.copy(busy = true, error = null, notice = null) }
        viewModelScope.launch {
            when (val res = repository.finishGoogleSignIn(token, error)) {
                is AuthResult.Success -> signedIn(res.user)
                is AuthResult.VerificationRequired -> update { it.copy(busy = false, notice = res.message) }
                is AuthResult.Failure -> update { it.copy(loading = false, busy = false, error = res.message) }
            }
        }
    }

    fun setError(message: String) {
        update { it.copy(busy = false, error = message) }
    }

    fun logout() {
        pollJob?.cancel()
        repository.logout()
        _state.value = AuthUiState(loading = false, authenticated = false)
    }

    /** Typing clears old messages. The green "verified" email stays until the email is changed. */
    fun clearMessages() {
        val s = _state.value
        if (s.error != null || s.notice != null || s.emailError != null) {
            _state.value = s.copy(error = null, notice = null, emailError = null)
        }
    }

    fun emailEdited() {
        clearMessages()
        if (_state.value.emailVerified || _state.value.unverified) {
            update { it.copy(emailVerified = false, unverified = false) }
        }
    }

    companion object {
        const val BAD_EMAIL = "Please fill a correct email ID."
        private val EMAIL_SHAPE = Regex("^[^@\\s]+@[^@\\s]+\\.[A-Za-z]{2,}$")
        private const val POLL_EVERY_MS = 3_000L
        private const val POLL_LIMIT_MS = 30 * 60 * 1_000L
    }
}

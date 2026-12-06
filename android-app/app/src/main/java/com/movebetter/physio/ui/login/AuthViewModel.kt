package com.movebetter.physio.ui.login

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.movebetter.physio.data.repository.AuthGateway
import com.movebetter.physio.data.repository.AuthResult
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

data class AuthUiState(
    val loading: Boolean = true,
    val busy: Boolean = false,
    val authenticated: Boolean = false,
    val awaitingVerification: Boolean = false,
    val pendingEmail: String = "",
    val fullName: String = "",
    val clinicName: String = "",
    val email: String = "",
    val error: String? = null,
    val notice: String? = null
)

class AuthViewModel(
    private val repository: AuthGateway
) : ViewModel() {

    private val _state = MutableStateFlow(AuthUiState())
    val state: StateFlow<AuthUiState> = _state.asStateFlow()

    init {
        restoreSession()
    }

    private fun restoreSession() {
        viewModelScope.launch {
            val user = repository.restoreSession()
            if (_state.value.authenticated) return@launch // Google sign-in finished first
            if (user != null) {
                _state.value = AuthUiState(
                    loading = false,
                    authenticated = true,
                    fullName = user.fullName,
                    clinicName = user.clinicName,
                    email = user.email
                )
            } else {
                _state.value = AuthUiState(loading = false, authenticated = false)
            }
        }
    }

    fun signInWithEmail(email: String, password: String) {
        val cleanEmail = email.trim()
        if (cleanEmail.isBlank() || password.isBlank()) {
            _state.value = _state.value.copy(
                error = "Please enter both email and password.",
                notice = null
            )
            return
        }

        _state.value = _state.value.copy(busy = true, error = null, notice = null)

        viewModelScope.launch {
            when (val res = repository.login(cleanEmail, password)) {
                is AuthResult.Success -> {
                    _state.value = AuthUiState(
                        loading = false,
                        busy = false,
                        authenticated = true,
                        fullName = res.user.fullName,
                        clinicName = res.user.clinicName,
                        email = res.user.email
                    )
                }
                is AuthResult.VerificationRequired -> {
                    _state.value = _state.value.copy(
                        busy = false,
                        awaitingVerification = true,
                        pendingEmail = res.email,
                        notice = res.message,
                        error = null
                    )
                }
                is AuthResult.Failure -> {
                    _state.value = _state.value.copy(
                        busy = false,
                        error = res.message
                    )
                }
            }
        }
    }

    fun signUpWithEmail(
        fullName: String,
        phone: String,
        clinicName: String,
        email: String,
        password: String
    ) {
        val cleanName = fullName.trim()
        val cleanPhone = phone.trim()
        val cleanClinic = clinicName.trim()
        val cleanEmail = email.trim()

        if (cleanName.length < 2) {
            _state.value = _state.value.copy(error = "Please enter your full name.", notice = null)
            return
        }
        if (cleanPhone.length < 8) {
            _state.value = _state.value.copy(error = "Please enter a valid phone number.", notice = null)
            return
        }
        if (cleanClinic.length < 2) {
            _state.value = _state.value.copy(error = "Please enter your clinic name.", notice = null)
            return
        }
        if (cleanEmail.isBlank() || !cleanEmail.contains("@")) {
            _state.value = _state.value.copy(error = "Please enter a valid email address.", notice = null)
            return
        }
        if (password.length < 6) {
            _state.value = _state.value.copy(error = "Password must be at least 6 characters.", notice = null)
            return
        }

        _state.value = _state.value.copy(busy = true, error = null, notice = null)

        viewModelScope.launch {
            when (val res = repository.signup(cleanName, cleanPhone, cleanClinic, cleanEmail, password)) {
                is AuthResult.Success -> {
                    _state.value = AuthUiState(
                        loading = false,
                        busy = false,
                        authenticated = true,
                        fullName = res.user.fullName,
                        clinicName = res.user.clinicName,
                        email = res.user.email
                    )
                }
                is AuthResult.VerificationRequired -> {
                    _state.value = _state.value.copy(
                        busy = false,
                        awaitingVerification = true,
                        pendingEmail = res.email,
                        notice = res.message,
                        error = null
                    )
                }
                is AuthResult.Failure -> {
                    _state.value = _state.value.copy(
                        busy = false,
                        error = res.message
                    )
                }
            }
        }
    }

    fun signInWithGoogle(activity: android.app.Activity) {
        _state.value = _state.value.copy(busy = false, error = null, notice = null)
        try {
            repository.startGoogleSignIn(activity)
        } catch (e: Exception) {
            _state.value = _state.value.copy(error = "Unable to start Google Sign-In.")
        }
    }

    /** Called when the browser returns to the app (movebetter://auth?token=… or ?error=…). */
    fun finishGoogleSignIn(token: String?, error: String?) {
        _state.value = _state.value.copy(busy = true, error = null, notice = null)
        viewModelScope.launch {
            when (val res = repository.finishGoogleSignIn(token, error)) {
                is AuthResult.Success -> {
                    _state.value = AuthUiState(
                        loading = false,
                        busy = false,
                        authenticated = true,
                        fullName = res.user.fullName,
                        clinicName = res.user.clinicName,
                        email = res.user.email
                    )
                }
                is AuthResult.VerificationRequired -> {
                    _state.value = _state.value.copy(busy = false, notice = res.message)
                }
                is AuthResult.Failure -> {
                    _state.value = _state.value.copy(loading = false, busy = false, error = res.message)
                }
            }
        }
    }

    fun resendVerification(email: String, password: String) {
        if (email.isBlank() || password.isBlank()) {
            _state.value = _state.value.copy(error = "Enter your email and password to resend verification link.")
            return
        }
        _state.value = _state.value.copy(busy = true, error = null, notice = null)
        viewModelScope.launch {
            val res = repository.resendVerificationEmail(email, password)
            res.fold(
                onSuccess = { msg -> _state.value = _state.value.copy(busy = false, notice = msg) },
                onFailure = { err -> _state.value = _state.value.copy(busy = false, error = err.message) }
            )
        }
    }

    fun sendPasswordReset(email: String) {
        val cleanEmail = email.trim()
        if (cleanEmail.isBlank()) {
            _state.value = _state.value.copy(
                error = "Enter your email to receive a password recovery link.",
                notice = null
            )
            return
        }

        _state.value = _state.value.copy(busy = true, error = null, notice = null)

        viewModelScope.launch {
            val res = repository.forgotPassword(cleanEmail)
            res.fold(
                onSuccess = { msg ->
                    _state.value = _state.value.copy(busy = false, notice = msg, error = null)
                },
                onFailure = { err ->
                    _state.value = _state.value.copy(busy = false, error = err.message)
                }
            )
        }
    }

    fun setError(message: String) {
        _state.value = _state.value.copy(busy = false, error = message)
    }

    fun logout() {
        repository.logout()
        _state.value = AuthUiState(loading = false, authenticated = false)
    }

    fun clearMessages() {
        if (_state.value.error != null || _state.value.notice != null) {
            _state.value = _state.value.copy(error = null, notice = null)
        }
    }
}
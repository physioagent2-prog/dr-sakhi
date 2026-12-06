package com.drsakhi.app.ui.auth

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.drsakhi.app.data.ClinicApi
import com.drsakhi.app.data.SessionManager
import com.drsakhi.app.data.SignupRequest
import com.drsakhi.app.data.userMessage
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

data class AuthState(val busy: Boolean = false, val error: String? = null)

class AuthViewModel(private val api: ClinicApi, private val session: SessionManager) : ViewModel() {
    private val _state = MutableStateFlow(AuthState())
    val state: StateFlow<AuthState> = _state.asStateFlow()

    fun login(email: String, password: String) {
        if (email.isBlank() || password.isEmpty()) {
            _state.value = AuthState(error = "Enter your email and password")
            return
        }
        submit { session.signIn(api.login(email.trim(), password)) }
    }

    fun signup(fullName: String, email: String, phone: String, password: String) {
        val problem = validateSignup(fullName, email, password)
        if (problem != null) {
            _state.value = AuthState(error = problem)
            return
        }
        submit { session.signIn(api.signup(SignupRequest(email.trim(), password, fullName.trim(), phone.trim()))) }
    }

    fun clearError() = _state.update { it.copy(error = null) }

    private fun submit(block: suspend () -> Unit) {
        if (_state.value.busy) return
        _state.value = AuthState(busy = true)
        viewModelScope.launch {
            try {
                block()
                _state.value = AuthState()
            } catch (e: Exception) {
                _state.value = AuthState(error = e.userMessage())
            }
        }
    }

    companion object {
        private val EMAIL = Regex("^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$")

        /** The same rules the server applies, checked before sending. */
        fun validateSignup(fullName: String, email: String, password: String): String? = when {
            fullName.isBlank() -> "Enter your full name"
            !EMAIL.matches(email.trim()) -> "Enter a valid email address"
            password.length < 8 -> "Password needs at least 8 characters"
            password.none { it.isDigit() } || password.none { it.isLetter() } ->
                "Password needs at least one letter and one number"
            else -> null
        }
    }
}

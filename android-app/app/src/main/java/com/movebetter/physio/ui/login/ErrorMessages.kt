package com.movebetter.physio.ui.login

/**
 * Every message shown on the Sign up, Login and Forgot password screens, in one place. Change the wording here.
 * The server sends a `code` (backend/app/error_messages.py). Raw Cognito errors are never shown.
 * Unknown errors fall back to "Something went wrong. Please try again."
 */
object ErrorMessages {
    const val GENERIC = "Something went wrong. Please try again."

    object Field {
        const val EMAIL_EMPTY = "Please enter your email address."
        const val EMAIL_INVALID_SIGNUP = "Enter a valid email, like name@example.com."
        const val EMAIL_INVALID = "Enter a valid email address."
        const val PASSWORD_EMPTY_SIGNUP = "Please create a password."
        const val PASSWORD_EMPTY = "Please enter your password."
        const val PASSWORD_SPACES = "Password cannot contain spaces."
        const val PASSWORD_WEAK = "Your password isn't strong enough yet. Please meet all the requirements above."
        const val CONFIRM_EMPTY = "Please re-enter your password."
        const val MISMATCH = "Passwords do not match."
        const val NAME_EMPTY = "Please enter your full name."
        const val PHONE_INVALID = "Please enter a valid phone number."
        const val CLINIC_EMPTY = "Please enter your clinic name."
    }

    /** Server codes to text. */
    val codes = mapOf(
        "email_invalid" to "Enter a valid email, like name@example.com.",
        "account_exists" to "An account with this email already exists.",
        "account_unverified" to "This email is waiting for verification.",
        "password_weak" to Field.PASSWORD_WEAK,
        "password_spaces" to Field.PASSWORD_SPACES,
        "verify_link_invalid" to "This link has expired or is invalid.",
        "bad_credentials" to "Incorrect email or password. Please try again.",
        "email_not_verified" to "Please verify your email before logging in.",
        "login_too_many" to "Too many attempts. Please try again in a few minutes or reset your password.",
        "account_disabled" to "This account has been disabled. Please contact support.",
        "session_expired" to "Your session has expired. Please log in again.",
        "reset_link_invalid" to "This reset link has expired or is invalid.",
        "password_reused" to "Choose a password you haven't used before.",
        "too_many" to "Too many attempts. Please wait a few minutes and try again.",
        "server_error" to GENERIC
    )

    object Success {
        fun signup(email: String) = "Account created! We sent a verification link to $email."
        const val WAITING = "Waiting for you to verify your email…"
        const val VERIFIED = "Email verified ✓"
        const val RESEND = "A new verification link has been sent."
        const val LOGIN = "Welcome back!"
        const val FORGOT_SENT = "If an account exists for this email, we've sent a reset link."
        const val PHONE_SOON = "🔒 Phone reset is coming soon. Please use email."
    }

    enum class Page { SignUp, Login, Forgot }

    /** The text for a failed request. [status] 0 means the server couldn't be reached. */
    fun forError(code: String, status: Int, page: Page): String {
        if (code == "network" || status == 0) {
            return if (page == Page.SignUp) "Something went wrong. Please check your connection and try again." else GENERIC
        }
        if (page == Page.Login && (code == "too_many" || (code.isEmpty() && status == 429))) {
            return codes.getValue("login_too_many")
        }
        codes[code]?.let { return it }
        if (status == 429) return codes.getValue("too_many")
        return GENERIC
    }
}

/** Field checks shared by the screens. Each returns a message, or null when the value is fine. */
object AuthValidation {
    private val EMAIL = Regex("^[^@\\s]+@[^@\\s]+\\.[^@\\s]{2,}$")

    fun email(value: String, signUp: Boolean = false): String? {
        val v = value.trim()
        return when {
            v.isEmpty() -> ErrorMessages.Field.EMAIL_EMPTY
            !EMAIL.matches(v) -> if (signUp) ErrorMessages.Field.EMAIL_INVALID_SIGNUP else ErrorMessages.Field.EMAIL_INVALID
            else -> null
        }
    }

    fun loginPassword(value: String): String? = if (value.isEmpty()) ErrorMessages.Field.PASSWORD_EMPTY else null

    fun newPassword(value: String): String? = when {
        value.isEmpty() -> ErrorMessages.Field.PASSWORD_EMPTY_SIGNUP
        value.any { it.isWhitespace() } -> ErrorMessages.Field.PASSWORD_SPACES
        else -> null
    }

    fun confirm(password: String, confirm: String): String? = when {
        confirm.isEmpty() -> ErrorMessages.Field.CONFIRM_EMPTY
        password != confirm -> ErrorMessages.Field.MISMATCH
        else -> null
    }

    fun fullName(value: String): String? = if (value.trim().length < 2) ErrorMessages.Field.NAME_EMPTY else null
    fun clinic(value: String): String? = if (value.trim().length < 2) ErrorMessages.Field.CLINIC_EMPTY else null
    fun phone(value: String): String? =
        if (value.filter { it.isDigit() }.length !in 7..15) ErrorMessages.Field.PHONE_INVALID else null
}

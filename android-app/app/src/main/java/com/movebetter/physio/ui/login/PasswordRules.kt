package com.movebetter.physio.ui.login

/** The same password rules the server and Cognito enforce. Shown as a live checklist on sign up. */
data class PasswordRule(val label: String, val met: Boolean)

object PasswordRules {
    fun check(password: String, confirm: String): List<PasswordRule> = listOf(
        PasswordRule("At least 8 characters", password.length >= 8),
        PasswordRule("One uppercase letter (A–Z)", password.any { it.isUpperCase() }),
        PasswordRule("One lowercase letter (a–z)", password.any { it.isLowerCase() }),
        PasswordRule("One number (0–9)", password.any { it.isDigit() }),
        PasswordRule(
            "One special character (@ # \$ ! % * ? &)",
            password.any { !it.isLetterOrDigit() && !it.isWhitespace() }
        ),
        PasswordRule("Passwords match", password.isNotEmpty() && password == confirm)
    )

    fun allMet(password: String, confirm: String): Boolean =
        check(password, confirm).all { it.met } && password.none { it.isWhitespace() }
}

package com.movebetter.physio

import com.movebetter.physio.ui.login.PasswordRules
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PasswordRulesTest {
    @Test
    fun strongMatchingPasswordPassesEveryRule() {
        assertTrue(PasswordRules.allMet("Secret@123", "Secret@123"))
    }

    @Test
    fun eachMissingRuleIsReported() {
        fun failing(pw: String, confirm: String = pw) =
            PasswordRules.check(pw, confirm).filterNot { it.met }.map { it.label }

        assertEquals(listOf("At least 8 characters"), failing("Se@12ab"))
        assertEquals(listOf("One uppercase letter (A-Z)"), failing("secret@123"))
        assertEquals(listOf("One lowercase letter (a-z)"), failing("SECRET@123"))
        assertEquals(listOf("One number (0-9)"), failing("Secret@abc"))
        assertEquals(listOf("One special character (@ # \$ ! % * ? &)"), failing("Secret1234"))
        assertEquals(listOf("Passwords match"), failing("Secret@123", "Secret@124"))
    }

    @Test
    fun emptyPasswordDoesNotCountAsMatching() {
        assertFalse(PasswordRules.allMet("", ""))
    }
}

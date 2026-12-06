package com.movebetter.physio

import com.movebetter.physio.ui.login.AuthValidation
import com.movebetter.physio.ui.login.ErrorMessages
import com.movebetter.physio.ui.login.ErrorMessages.Page
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class ErrorMessagesTest {
    @Test
    fun serverCodesBecomeFriendlyText() {
        assertEquals("Incorrect email or password. Please try again.", ErrorMessages.forError("bad_credentials", 401, Page.Login))
        assertEquals(
            "Too many attempts. Please try again in a few minutes or reset your password.",
            ErrorMessages.forError("too_many", 429, Page.Login)
        )
        assertEquals("Too many attempts. Please wait a few minutes and try again.", ErrorMessages.forError("too_many", 429, Page.Forgot))
        assertEquals(
            "Something went wrong. Please check your connection and try again.",
            ErrorMessages.forError("network", 0, Page.SignUp)
        )
        assertEquals("Something went wrong. Please try again.", ErrorMessages.forError("network", 0, Page.Login))
        assertEquals("Something went wrong. Please try again.", ErrorMessages.forError("SomeCognitoException", 400, Page.Login))
    }

    @Test
    fun fieldChecks() {
        assertEquals("Please enter your email address.", AuthValidation.email(""))
        assertEquals("Enter a valid email address.", AuthValidation.email("abc"))
        assertEquals("Enter a valid email, like name@example.com.", AuthValidation.email("abc@", signUp = true))
        assertNull(AuthValidation.email("name@example.com"))
        assertEquals("Please create a password.", AuthValidation.newPassword(""))
        assertEquals("Password cannot contain spaces.", AuthValidation.newPassword("Has space1!"))
        assertEquals("Please re-enter your password.", AuthValidation.confirm("Secret@123", ""))
        assertEquals("Passwords do not match.", AuthValidation.confirm("Secret@123", "Secret@124"))
        assertEquals("Please enter your password.", AuthValidation.loginPassword(""))
    }
}

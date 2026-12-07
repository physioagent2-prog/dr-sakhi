package com.movebetter.physio

import com.movebetter.physio.data.network.AuthReturn
import org.junit.Assert.assertEquals
import org.junit.Test

class AuthReturnTest {
    private val base = "https://srv.example/app/"

    @Test
    fun `google success reloads the clinic page with a fresh address`() {
        assertEquals("https://srv.example/app/?signin=7", AuthReturn.clinicUrl(base, "tok", null, 7))
        // a different nonce each time forces a real reload even if the page is already open
        assertEquals("https://srv.example/app/?signin=8", AuthReturn.clinicUrl(base, "tok", null, 8))
    }

    @Test
    fun `google failure shows the reason on the sign-in page`() {
        assertEquals(
            "https://srv.example/app/?signin=1#sso_error=Your%20Google%20account%20did%20not%20share%20an%20email%20address.",
            AuthReturn.clinicUrl(base, null, "Your Google account did not share an email address.", 1)
        )
        assertEquals(
            "https://srv.example/app/?signin=2#sso_error=Google%20sign-in%20was%20cancelled.",
            AuthReturn.clinicUrl(base, "", "  ", 2)
        )
    }
}

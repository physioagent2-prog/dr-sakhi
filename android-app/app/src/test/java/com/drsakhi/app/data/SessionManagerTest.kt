package com.drsakhi.app.data

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class SessionManagerTest {
    private val user = User("u1", "a@b.co", "Asha", "", "Therapist", "x")

    @Test fun `sign in saves the token and user, sign out clears them`() {
        val storage = InMemorySessionStorage()
        val session = SessionManager(storage, "https://default")
        assertNull(session.user.value)

        session.signIn(TokenResponse("t", user = user))
        assertEquals("t", storage.token)
        assertEquals(user, session.user.value)

        // A fresh manager restores the signed-in user from storage.
        assertEquals(user, SessionManager(storage, "https://default").user.value)

        session.signOut()
        assertNull(storage.token)
        assertNull(session.user.value)
    }

    @Test fun `server address falls back to the default`() {
        val session = SessionManager(InMemorySessionStorage(), "https://default")
        assertTrue(session.usingDefaultServer)
        session.setServerUrl(" https://prod.example.com/ ")
        assertEquals("https://prod.example.com", session.serverUrl)
        assertFalse(session.usingDefaultServer)
        session.setServerUrl(null)
        assertEquals("https://default", session.serverUrl)
    }

    @Test fun `profile updates after sign out are ignored`() {
        val session = SessionManager(InMemorySessionStorage(), "https://default")
        session.updateUser(user)
        assertNull(session.user.value)
    }
}

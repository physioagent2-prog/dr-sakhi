package com.drsakhi.app.data

import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.OkHttpClient
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Before
import org.junit.Test

class HttpClinicApiTest {
    private lateinit var server: MockWebServer
    private var token: String? = null
    private var unauthorized = false
    private lateinit var api: HttpClinicApi

    @Before fun setUp() {
        server = MockWebServer().apply { start() }
        api = HttpClinicApi(
            OkHttpClient(),
            baseUrl = { server.url("/").toString() },
            token = { token },
            onUnauthorized = { unauthorized = true },
        )
    }

    @After fun tearDown() = server.shutdown()

    private fun json(body: String, code: Int = 200) =
        MockResponse().setResponseCode(code).setHeader("Content-Type", "application/json").setBody(body)

    @Test fun `login sends snake_case JSON and reads the token`() = runTest {
        server.enqueue(
            json("""{"access_token":"abc","token_type":"bearer","expires_in":3600,
                "user":{"id":"u1","email":"demo@example.com","full_name":"Asha Demo","phone":"","role":"Therapist","created_at":"x"}}"""),
        )
        val res = api.login(" demo@example.com ", "Demo1234")
        assertEquals("abc", res.accessToken)
        assertEquals("Asha Demo", res.user.fullName)

        val req = server.takeRequest()
        assertEquals("POST", req.method)
        assertEquals("/api/auth/login", req.path)
        val sent = AppJson.parseToJsonElement(req.body.readUtf8()).jsonObject
        assertEquals("demo@example.com", sent["email"]!!.jsonPrimitive.content)
        assertNull(req.getHeader("Authorization"))
    }

    @Test fun `sends the bearer token and reads lists with unknown fields`() = runTest {
        token = "t0k"
        server.enqueue(json("""[{"id":"p1","full_name":"Ravi","created_by":"u1","created_at":"a","updated_at":"b","extra_field":1}]"""))
        val patients = api.patients()
        assertEquals("Ravi", patients.single().fullName)
        assertEquals("Bearer t0k", server.takeRequest().getHeader("Authorization"))
    }

    @Test fun `latest record returns null when there is none`() = runTest {
        server.enqueue(json("null"))
        assertNull(api.latestAssessment("p1", 2))
        assertEquals("/api/patients/p1/assessments/latest?session_number=2", server.takeRequest().path)
    }

    @Test fun `latest record parses a saved assessment`() = runTest {
        server.enqueue(
            json("""{"id":"x","patient_id":"p1","session_number":1,"created_at":"a","updated_at":"2026-12-01T00:00:00Z",
                "chief_complaint":"Knee","pain_score":6,"pain_types":["Sharp"],"created_by":"u1"}"""),
        )
        val a = api.latestAssessment("p1", 1)!!
        assertEquals("Knee", a.chiefComplaint)
        assertEquals(6, a.painScore)
        assertEquals(listOf("Sharp"), a.painTypes)
        assertEquals("2026-12-01T00:00:00Z", a.updatedAt)
    }

    @Test fun `401 with a token signs out and shows the server message`() = runTest {
        token = "expired"
        server.enqueue(json("""{"detail":"Token expired"}""", 401))
        try {
            api.dashboard()
            fail("expected ApiException")
        } catch (e: ApiException) {
            assertEquals(401, e.status)
            assertEquals("Token expired", e.message)
        }
        assertTrue(unauthorized)
    }

    @Test fun `wrong password does not trigger sign out`() = runTest {
        server.enqueue(json("""{"detail":"Wrong email or password"}""", 401))
        try {
            api.login("a@b.co", "x")
            fail("expected ApiException")
        } catch (e: ApiException) {
            assertEquals("Wrong email or password", e.message)
        }
        assertFalse(unauthorized)
    }

    @Test fun `change password accepts 204 No Content`() = runTest {
        server.enqueue(MockResponse().setResponseCode(204))
        api.changePassword("old12345", "new12345")
        val req = server.takeRequest()
        assertEquals("/api/auth/change-password", req.path)
        assertTrue(req.body.readUtf8().contains("\"current_password\":\"old12345\""))
    }

    @Test fun `cancel uses DELETE and restore uses POST`() = runTest {
        val appt = """{"id":"a1","patient_id":"p1","patient_name":"Ravi","date":"2026-12-06","time":"10:00",
            "session_type":"Review","session_number":1,"status":"Cancelled","created_at":"x","updated_at":"y"}"""
        server.enqueue(json(appt))
        server.enqueue(json(appt.replace("Cancelled", "Pending")))
        assertEquals("Cancelled", api.cancelAppointment("a1").status)
        assertEquals("Pending", api.restoreAppointment("a1").status)
        assertEquals("DELETE", server.takeRequest().method)
        server.takeRequest().let {
            assertEquals("POST", it.method)
            assertEquals("/api/appointments/a1/restore", it.path)
        }
    }

    @Test fun `unreachable server gives a friendly message`() = runTest {
        server.shutdown()
        try {
            api.health()
            fail("expected ApiException")
        } catch (e: ApiException) {
            assertEquals(0, e.status)
            assertTrue(e.message!!.startsWith("Cannot reach the server"))
        }
    }

    @Test fun `reads FastAPI validation errors`() {
        val body = """{"detail":[{"loc":["body","full_name"],"msg":"Field required"},{"loc":["body","email"],"msg":"not a valid email"}]}"""
        assertEquals("full name: Field required; email: not a valid email", HttpClinicApi.errorMessage(body, 422))
        assertEquals("Server error. Please try again.", HttpClinicApi.errorMessage("<html>", 502))
        assertEquals("Request failed (404)", HttpClinicApi.errorMessage("", 404))
    }
}

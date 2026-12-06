package com.drsakhi.app.ui

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTextReplacement
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.drsakhi.app.AppDeps
import com.drsakhi.app.LocalDeps
import com.drsakhi.app.data.AppointmentStatus
import com.drsakhi.app.fake.FakeClinicApi
import com.drsakhi.app.ui.theme.DrSakhiTheme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config

/** Compose UI tests of the whole app against a fake backend, run on the JVM with Robolectric. */
@RunWith(AndroidJUnit4::class)
@Config(sdk = [34], qualifiers = "w411dp-h891dp-xxhdpi")
class AppFlowTest {
    @get:Rule val rule = createComposeRule()

    private fun launch(deps: AppDeps) {
        rule.setContent {
            DrSakhiTheme {
                CompositionLocalProvider(LocalDeps provides deps) { DrSakhiRoot() }
            }
        }
    }

    @Test fun `wrong password shows an error, right password opens the dashboard`() {
        val deps = FakeClinicApi.deps()
        launch(deps)

        rule.onNodeWithTag("email").performTextInput("demo@example.com")
        rule.onNodeWithTag("password").performTextInput("wrong")
        rule.onNodeWithTag("signIn").performScrollTo().performClick()
        rule.onNodeWithText("Wrong email or password").assertIsDisplayed()

        rule.onNodeWithTag("password").performTextReplacement("Demo1234")
        rule.onNodeWithTag("signIn").performScrollTo().performClick()
        rule.waitForIdle()
        rule.onNodeWithText("Today's schedule").assertIsDisplayed()
        rule.onNodeWithTag("stat:Pending Appointments").assertIsDisplayed()
        assertEquals("Asha Demo", deps.session.user.value?.fullName)
    }

    @Test fun `create an account`() {
        val deps = FakeClinicApi.deps()
        launch(deps)
        rule.onNodeWithTag("goSignup").performClick()
        rule.onNodeWithTag("name").performTextInput("Neha Patel")
        rule.onNodeWithTag("email").performTextInput("neha@example.com")
        rule.onNodeWithTag("password").performTextInput("short")
        rule.onNodeWithTag("createAccount").performScrollTo().performClick()
        rule.onNodeWithText("Password needs at least 8 characters").assertIsDisplayed()

        rule.onNodeWithTag("password").performTextReplacement("Strong123")
        rule.onNodeWithTag("createAccount").performScrollTo().performClick()
        rule.waitForIdle()
        assertEquals("neha@example.com", deps.session.user.value?.email)
    }

    @Test fun `add a patient and record an assessment`() {
        val api = FakeClinicApi()
        launch(FakeClinicApi.deps(api, signedIn = true))

        rule.onNodeWithTag("tab:patients").performClick()
        rule.onNodeWithTag("patient:Ravi Kumar").assertIsDisplayed()
        rule.onNodeWithTag("search").performTextInput("meera")
        rule.onNodeWithTag("patient:Meera Shah").assertIsDisplayed()
        rule.onNodeWithTag("patient:Ravi Kumar").assertDoesNotExist()

        rule.onNodeWithTag("addPatient").performClick()
        rule.onNodeWithTag("savePatient").performScrollTo().performClick()
        rule.onNodeWithText("Enter the patient's full name").assertIsDisplayed()
        rule.onNodeWithTag("fullName").performTextInput("Kiran Rao")
        rule.onNodeWithTag("phone").performTextInput("9000000000")
        rule.onNodeWithTag("savePatient").performScrollTo().performClick()
        rule.waitForIdle()

        // Lands on the new patient's page.
        val created = api.patients.single { it.fullName == "Kiran Rao" }
        rule.onNodeWithText("No appointments yet.").assertIsDisplayed()

        rule.onNodeWithTag("ptab:Assessment").performClick()
        rule.waitForIdle()
        rule.onNodeWithTag("chiefComplaint").performTextInput("Lower back pain")
        rule.onNodeWithText("Sharp").performClick()
        rule.onNodeWithTag("saveRecord").performScrollTo().performClick()
        rule.waitForIdle()
        val saved = api.assessments[created.id to 1]
        assertNotNull(saved)
        assertEquals("Lower back pain", saved!!.chiefComplaint)
        assertEquals(listOf("Sharp"), saved.painTypes)
    }

    @Test fun `confirm a pending appointment, cancel it and restore it from the trash`() {
        val api = FakeClinicApi()
        launch(FakeClinicApi.deps(api, signedIn = true))

        rule.onNodeWithTag("tab:appointments").performClick()
        rule.onNodeWithTag("confirm:a2").performClick()
        rule.waitForIdle()
        assertEquals(AppointmentStatus.CONFIRMED, api.appointments.first { it.id == "a2" }.status)

        rule.onNodeWithTag("edit:a2").performClick()
        rule.onNodeWithTag("cancelAppointment").performScrollTo().performClick()
        rule.onNodeWithTag("confirm").performClick()
        rule.waitForIdle()
        assertEquals(AppointmentStatus.CANCELLED, api.appointments.first { it.id == "a2" }.status)

        rule.onNodeWithTag("tab:more").performClick()
        rule.onNodeWithTag("more:trash").performClick()
        rule.onNodeWithText("Meera Shah").assertIsDisplayed()
        rule.onNodeWithTag("restore:a2").performClick()
        rule.waitForIdle()
        assertEquals(AppointmentStatus.PENDING, api.appointments.first { it.id == "a2" }.status)
        rule.onNodeWithText("The trash is empty.").assertIsDisplayed()
    }

    @Test fun `book an appointment from a patient's page`() {
        val api = FakeClinicApi()
        launch(FakeClinicApi.deps(api, signedIn = true))
        rule.onNodeWithTag("tab:patients").performClick()
        rule.onNodeWithTag("patient:Ravi Kumar").performClick()
        rule.onNodeWithTag("bookSession").performClick()
        rule.onNodeWithTag("stepper:Session number").assertIsDisplayed()
        rule.onNodeWithTag("saveAppointment").performScrollTo().performClick()
        rule.waitForIdle()
        val booked = api.appointments.last()
        assertEquals("p1", booked.patientId)
        assertEquals(2, booked.sessionNumber)
        assertEquals("Follow-up", booked.sessionType)
    }

    @Test fun `assistant shows replies and errors, and sign out returns to login`() {
        val api = FakeClinicApi()
        val deps = FakeClinicApi.deps(api, signedIn = true)
        launch(deps)

        rule.onNodeWithTag("tab:more").performClick()
        rule.onNodeWithTag("more:assistant").performClick()
        rule.onNodeWithTag("chatInput").performTextInput("Knee exercises?")
        rule.onNodeWithTag("chatSend").performClick()
        rule.waitForIdle()
        rule.onNodeWithText("Try isometric quad sets.").assertIsDisplayed()

        api.chatReply = null
        rule.onNodeWithTag("chatInput").performTextInput("Again?")
        rule.onNodeWithTag("chatSend").performClick()
        rule.waitForIdle()
        rule.onNodeWithText("The AI assistant is turned off").assertIsDisplayed()

        rule.onNodeWithTag("tab:more").performClick()
        rule.onNodeWithTag("more:account").performClick()
        rule.onNodeWithTag("signOut").performScrollTo().performClick()
        rule.waitForIdle()
        assertNull(deps.session.user.value)
        rule.onNodeWithTag("signIn").assertIsDisplayed()
    }
}

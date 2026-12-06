package com.drsakhi.app.ui

import com.drsakhi.app.data.Appointment
import com.drsakhi.app.data.AppointmentStatus
import com.drsakhi.app.data.InMemorySessionStorage
import com.drsakhi.app.data.SessionManager
import com.drsakhi.app.fake.FakeClinicApi
import com.drsakhi.app.ui.appointments.AppointmentFormViewModel
import com.drsakhi.app.ui.appointments.AppointmentsViewModel
import com.drsakhi.app.ui.appointments.Range
import com.drsakhi.app.ui.auth.AuthViewModel
import com.drsakhi.app.ui.patients.PatientsViewModel
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.setMain
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class ViewModelTest {
    @Before fun setUp() = Dispatchers.setMain(UnconfinedTestDispatcher())
    @After fun tearDown() = Dispatchers.resetMain()

    @Test fun `login signs in with good credentials and shows the error otherwise`() {
        val api = FakeClinicApi()
        val session = SessionManager(InMemorySessionStorage(), "https://x")
        val vm = AuthViewModel(api, session)

        vm.login("demo@example.com", "nope")
        assertEquals("Wrong email or password", vm.state.value.error)
        assertNull(session.user.value)

        vm.login("demo@example.com", "Demo1234")
        assertNull(vm.state.value.error)
        assertEquals("Asha Demo", session.user.value?.fullName)
    }

    @Test fun `signup checks the password rules before calling the server`() {
        assertEquals("Password needs at least 8 characters", AuthViewModel.validateSignup("A", "a@b.co", "short1"))
        assertEquals("Password needs at least one letter and one number", AuthViewModel.validateSignup("A", "a@b.co", "abcdefgh"))
        assertEquals("Enter a valid email address", AuthViewModel.validateSignup("A", "nope", "abcd1234"))
        assertNull(AuthViewModel.validateSignup("A", "a@b.co", "abcd1234"))
    }

    @Test fun `patient search matches name, phone and email`() {
        val list = FakeClinicApi().patients
        assertEquals(listOf("Ravi Kumar"), PatientsViewModel.filter(list, "ravi").map { it.fullName })
        assertEquals(listOf("Meera Shah"), PatientsViewModel.filter(list, "91234").map { it.fullName })
        assertEquals(listOf("Meera Shah"), PatientsViewModel.filter(list, "MEERA@").map { it.fullName })
        assertEquals(2, PatientsViewModel.filter(list, " ").size)
    }

    @Test fun `appointments group by day and filter by range and status`() {
        fun a(id: String, date: String, time: String, status: String = AppointmentStatus.CONFIRMED) =
            Appointment(id, "p", "P", date, time, status = status)
        val items = listOf(
            a("1", "2026-12-05", "10:00"),
            a("2", "2026-12-06", "11:00"),
            a("3", "2026-12-06", "09:00", AppointmentStatus.PENDING),
            a("4", "2026-12-07", "08:00", AppointmentStatus.CANCELLED),
        )
        val upcoming = AppointmentsViewModel.group(items, Range.UPCOMING, null, today = "2026-12-06")
        assertEquals(listOf("2026-12-06"), upcoming.map { it.first })
        assertEquals(listOf("3", "2"), upcoming.single().second.map { it.id })

        val past = AppointmentsViewModel.group(items, Range.PAST, null, today = "2026-12-06")
        assertEquals(listOf("1"), past.flatMap { it.second }.map { it.id })

        val pending = AppointmentsViewModel.group(items, Range.ALL, AppointmentStatus.PENDING, today = "2026-12-06")
        assertEquals(listOf("3"), pending.flatMap { it.second }.map { it.id })
    }

    @Test fun `booking a taken slot shows the clash and a free slot succeeds`() {
        val api = FakeClinicApi()
        val vm = AppointmentFormViewModel(api, appointmentId = null, patientId = "p2", nextSession = 3)
        assertEquals("Follow-up", vm.state.value.form.sessionType)
        vm.edit { it.copy(date = api.today, time = "09:30") }
        vm.save()
        assertTrue(vm.state.value.error!!.contains("already booked"))

        vm.edit { it.copy(time = "15:00") }
        vm.save()
        assertTrue(vm.state.value.done)
        assertNotNull(api.appointments.find { it.patientId == "p2" && it.time == "15:00" && it.sessionNumber == 3 })
    }

    @Test fun `cancel moves an appointment to the trash`() {
        val api = FakeClinicApi()
        val vm = AppointmentFormViewModel(api, appointmentId = "a1", patientId = null, nextSession = 1)
        assertEquals("Ravi Kumar", vm.state.value.existing?.patientName)
        vm.cancelAppointment()
        assertTrue(vm.state.value.done)
        assertEquals(AppointmentStatus.CANCELLED, api.appointments.first { it.id == "a1" }.status)
    }
}

package com.drsakhi.app.ui.appointments

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import androidx.lifecycle.viewmodel.compose.viewModel
import com.drsakhi.app.LocalDeps
import com.drsakhi.app.data.Appointment
import com.drsakhi.app.data.AppointmentInput
import com.drsakhi.app.data.AppointmentStatus
import com.drsakhi.app.data.AppointmentUpdate
import com.drsakhi.app.data.ClinicApi
import com.drsakhi.app.data.Options
import com.drsakhi.app.data.Patient
import com.drsakhi.app.data.userMessage
import com.drsakhi.app.ui.components.ConfirmDialog
import com.drsakhi.app.ui.components.DateField
import com.drsakhi.app.ui.components.DropdownField
import com.drsakhi.app.ui.components.ErrorBanner
import com.drsakhi.app.ui.components.FormField
import com.drsakhi.app.ui.components.FullScreenLoading
import com.drsakhi.app.ui.components.ScreenScaffold
import com.drsakhi.app.ui.components.Stepper
import com.drsakhi.app.ui.components.TimeField
import com.drsakhi.app.ui.components.todayIso
import com.drsakhi.app.ui.theme.Danger
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

data class AppointmentForm(
    val patientId: String = "",
    val date: String = todayIso(),
    val time: String = "10:00",
    val sessionType: String = Options.sessionTypes.first(),
    val sessionNumber: Int = 1,
    val status: String = AppointmentStatus.CONFIRMED,
    val notes: String = "",
)

data class AppointmentFormState(
    val form: AppointmentForm = AppointmentForm(),
    val existing: Appointment? = null,
    val patients: List<Patient> = emptyList(),
    val loading: Boolean = false,
    val busy: Boolean = false,
    val error: String? = null,
    val done: Boolean = false,
)

/** Books a new appointment, or edits / cancels an existing one. */
class AppointmentFormViewModel(
    private val api: ClinicApi,
    private val appointmentId: String?,
    patientId: String?,
    nextSession: Int,
) : ViewModel() {
    private val _state = MutableStateFlow(
        AppointmentFormState(
            form = AppointmentForm(
                patientId = patientId.orEmpty(),
                sessionNumber = nextSession,
                sessionType = if (nextSession > 1) "Follow-up" else "Initial Assessment",
            ),
            loading = appointmentId != null || patientId == null,
        ),
    )
    val state: StateFlow<AppointmentFormState> = _state.asStateFlow()

    val isEditing get() = appointmentId != null

    init {
        viewModelScope.launch {
            try {
                if (appointmentId != null) {
                    val a = api.appointment(appointmentId)
                    _state.update {
                        it.copy(
                            existing = a,
                            loading = false,
                            form = AppointmentForm(a.patientId, a.date, a.time, a.sessionType, a.sessionNumber, a.status, a.notes),
                        )
                    }
                } else if (patientId == null) {
                    val patients = api.patients().sortedBy { it.fullName.lowercase() }
                    _state.update { it.copy(patients = patients, loading = false) }
                }
            } catch (e: Exception) {
                _state.update { it.copy(loading = false, error = e.userMessage()) }
            }
        }
    }

    fun edit(change: (AppointmentForm) -> AppointmentForm) = _state.update { it.copy(form = change(it.form), error = null) }

    fun save() {
        val f = _state.value.form
        if (f.patientId.isBlank()) {
            _state.update { it.copy(error = "Choose a patient") }
            return
        }
        submit {
            if (appointmentId != null) {
                api.updateAppointment(
                    appointmentId,
                    AppointmentUpdate(f.date, f.time, f.sessionType, f.sessionNumber, f.status, f.notes),
                )
            } else {
                // New bookings start as Pending or Confirmed only.
                val status = if (f.status == AppointmentStatus.PENDING) AppointmentStatus.PENDING else AppointmentStatus.CONFIRMED
                api.bookAppointment(AppointmentInput(f.patientId, f.date, f.time, f.sessionType, f.sessionNumber, status, f.notes))
            }
        }
    }

    fun cancelAppointment() {
        val id = appointmentId ?: return
        submit { api.cancelAppointment(id) }
    }

    private fun submit(block: suspend () -> Unit) {
        if (_state.value.busy) return
        _state.update { it.copy(busy = true, error = null) }
        viewModelScope.launch {
            try {
                block()
                _state.update { it.copy(busy = false, done = true) }
            } catch (e: Exception) {
                _state.update { it.copy(busy = false, error = e.userMessage()) }
            }
        }
    }
}

@Composable
fun AppointmentFormScreen(appointmentId: String?, patientId: String?, nextSession: Int, onDone: () -> Unit) {
    val deps = LocalDeps.current
    val vm: AppointmentFormViewModel = viewModel { AppointmentFormViewModel(deps.api, appointmentId, patientId, nextSession) }
    val state by vm.state.collectAsState()
    var confirmCancel by rememberSaveable { mutableStateOf(false) }
    LaunchedEffect(state.done) { if (state.done) onDone() }

    val title = state.existing?.let { "Appointment · ${it.patientName}" } ?: "Book appointment"
    ScreenScaffold(title = title, onBack = onDone) { padding ->
        if (state.loading) {
            FullScreenLoading()
            return@ScreenScaffold
        }
        val f = state.form
        Column(
            Modifier.padding(padding).imePadding().fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            if (!vm.isEditing && patientId == null) {
                val names = state.patients.associate { it.id to (it.fullName + if (it.phone.isNotBlank()) " · ${it.phone}" else "") }
                DropdownField(
                    "Patient",
                    f.patientId,
                    state.patients.map { it.id },
                    { id -> vm.edit { it.copy(patientId = id) } },
                    display = { names[it] ?: "Select a patient…" },
                )
            }
            DateField("Date", f.date, { d -> if (d != null) vm.edit { it.copy(date = d) } })
            TimeField("Time", f.time, { t -> vm.edit { it.copy(time = t) } })
            DropdownField(
                "Session type",
                f.sessionType,
                (Options.sessionTypes + f.sessionType).distinct(),
                { s -> vm.edit { it.copy(sessionType = s) } },
            )
            Stepper("Session number", f.sessionNumber, { n -> vm.edit { it.copy(sessionNumber = n) } })
            val statuses = buildList {
                add(AppointmentStatus.PENDING)
                add(AppointmentStatus.CONFIRMED)
                if (vm.isEditing) add(AppointmentStatus.COMPLETED)
            }
            DropdownField("Status", f.status, statuses, { s -> vm.edit { it.copy(status = s) } })
            FormField("Notes", f.notes, { n -> vm.edit { it.copy(notes = n) } }, lines = 3)
            ErrorBanner(state.error)
            Button(
                onClick = vm::save,
                enabled = !state.busy,
                modifier = Modifier.fillMaxWidth().height(48.dp).testTag("saveAppointment"),
            ) { Text(if (state.busy) "Saving…" else if (vm.isEditing) "Save changes" else "Book") }
            if (vm.isEditing && state.existing?.status != AppointmentStatus.CANCELLED) {
                Row {
                    OutlinedButton(
                        onClick = { confirmCancel = true },
                        enabled = !state.busy,
                        modifier = Modifier.fillMaxWidth().testTag("cancelAppointment"),
                    ) { Text("Cancel appointment", color = Danger) }
                }
            }
        }
    }

    if (confirmCancel) {
        ConfirmDialog(
            title = "Cancel this appointment?",
            text = "It moves to the trash. You can restore it there for one hour.",
            confirmLabel = "Cancel appointment",
            onConfirm = {
                confirmCancel = false
                vm.cancelAppointment()
            },
            onDismiss = { confirmCancel = false },
        )
    }
}

package com.drsakhi.app.ui.patients

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material3.Button
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ScrollableTabRow
import androidx.compose.material3.Tab
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.lifecycle.viewmodel.compose.viewModel
import com.drsakhi.app.LocalDeps
import com.drsakhi.app.data.ClinicApi
import com.drsakhi.app.data.PatientProfile
import com.drsakhi.app.ui.Format
import com.drsakhi.app.ui.LoadViewModel
import com.drsakhi.app.ui.clinical.AssessmentForm
import com.drsakhi.app.ui.clinical.SessionPlanForm
import com.drsakhi.app.ui.clinical.TreatmentPlanForm
import com.drsakhi.app.ui.components.Avatar
import com.drsakhi.app.ui.components.DetailRow
import com.drsakhi.app.ui.components.EmptyState
import com.drsakhi.app.ui.components.ErrorBanner
import com.drsakhi.app.ui.components.FullScreenLoading
import com.drsakhi.app.ui.components.ScreenScaffold
import com.drsakhi.app.ui.components.SectionCard
import com.drsakhi.app.ui.components.StatusBadge
import com.drsakhi.app.ui.components.Stepper
import com.drsakhi.app.ui.theme.Muted

class PatientDetailViewModel(private val api: ClinicApi, private val patientId: String) : LoadViewModel<PatientProfile>() {
    override suspend fun fetch() = api.patientProfile(patientId)
}

private val TABS = listOf("Overview", "Assessment", "Session Design", "Treatment Plan")

@Composable
fun PatientDetailScreen(
    patientId: String,
    initialTab: Int = 0,
    onBack: () -> Unit,
    onEdit: () -> Unit,
    onBook: (nextSession: Int) -> Unit,
    onOpenAppointment: (String) -> Unit,
) {
    val deps = LocalDeps.current
    val vm: PatientDetailViewModel = viewModel { PatientDetailViewModel(deps.api, patientId) }
    val state by vm.state.collectAsState()
    var tab by rememberSaveable { mutableIntStateOf(initialTab) }
    var chosenSession by rememberSaveable { mutableStateOf<Int?>(null) }
    LaunchedEffect(Unit) { vm.load() }

    val profile = state.data
    ScreenScaffold(
        title = profile?.patient?.fullName ?: "Patient",
        onBack = onBack,
        actions = {
            if (profile != null) {
                IconButton(onClick = onEdit, modifier = Modifier.testTag("editPatient")) {
                    Icon(Icons.Default.Edit, contentDescription = "Edit patient")
                }
            }
        },
    ) { padding ->
        if (profile == null) {
            Column(Modifier.padding(padding).padding(16.dp)) {
                ErrorBanner(state.error, onRetry = vm::load)
                if (state.error == null) FullScreenLoading()
            }
            return@ScreenScaffold
        }
        val patient = profile.patient
        val appointments = profile.appointments
        val maxSession = (appointments.maxOfOrNull { it.sessionNumber } ?: 1).coerceAtLeast(1)
        val session = chosenSession ?: maxSession
        val nextSession = if (appointments.isEmpty()) 1 else maxSession + 1

        Column(Modifier.padding(padding).fillMaxSize()) {
            ScrollableTabRow(selectedTabIndex = tab, edgePadding = 16.dp, containerColor = MaterialTheme.colorScheme.background) {
                TABS.forEachIndexed { i, label ->
                    Tab(selected = tab == i, onClick = { tab = i }, text = { Text(label) }, modifier = Modifier.testTag("ptab:$label"))
                }
            }
            LazyColumn(
                Modifier.fillMaxSize().imePadding(),
                contentPadding = PaddingValues(16.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                if (tab == 0) {
                    item {
                        SectionCard {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Avatar(patient.fullName, size = 56)
                                Spacer(Modifier.width(12.dp))
                                Column(Modifier.weight(1f)) {
                                    Text(patient.fullName, style = MaterialTheme.typography.titleLarge)
                                    Text(
                                        listOfNotNull(
                                            patient.gender.ifBlank { null },
                                            Format.age(patient.dateOfBirth)?.let { "$it yrs" },
                                            patient.phone.ifBlank { null },
                                            patient.occupation.ifBlank { null },
                                        ).joinToString(" · ").ifBlank { "No details yet" },
                                        color = Muted,
                                    )
                                }
                            }
                            Button(onClick = { onBook(nextSession) }, modifier = Modifier.fillMaxWidth().testTag("bookSession")) {
                                Icon(Icons.Default.Add, contentDescription = null)
                                Text("Book session")
                            }
                        }
                    }
                    item {
                        SectionCard(title = "Details") {
                            DetailRow("Date of birth", Format.date(patient.dateOfBirth))
                            DetailRow("Phone", patient.phone)
                            DetailRow("Email", patient.email.orEmpty())
                            DetailRow("Address", patient.address)
                            DetailRow("Medical history", patient.medicalHistory)
                        }
                    }
                    item {
                        SectionCard(title = "Appointments") {
                            if (appointments.isEmpty()) EmptyState("No appointments yet.")
                            appointments.forEachIndexed { i, a ->
                                if (i > 0) HorizontalDivider()
                                Row(
                                    Modifier.fillMaxWidth().clickable { onOpenAppointment(a.id) }.padding(vertical = 4.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                ) {
                                    Column(Modifier.weight(1f)) {
                                        Text("${Format.date(a.date)} · ${Format.time(a.time)}", fontWeight = FontWeight.SemiBold)
                                        Text("Session ${a.sessionNumber} · ${a.sessionType}", color = Muted, style = MaterialTheme.typography.bodySmall)
                                    }
                                    StatusBadge(a.status)
                                }
                            }
                        }
                    }
                } else {
                    item { Stepper("Session", session, { chosenSession = it }) }
                    item {
                        when (tab) {
                            1 -> AssessmentForm(patientId, session)
                            2 -> SessionPlanForm(patientId, session)
                            else -> TreatmentPlanForm(patientId, session)
                        }
                    }
                }
            }
        }
    }
}

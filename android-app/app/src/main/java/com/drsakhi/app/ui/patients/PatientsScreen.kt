package com.drsakhi.app.ui.patients

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.PersonAdd
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExtendedFloatingActionButton
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.viewmodel.compose.viewModel
import com.drsakhi.app.LocalDeps
import com.drsakhi.app.data.ClinicApi
import com.drsakhi.app.data.Patient
import com.drsakhi.app.ui.Format
import com.drsakhi.app.ui.LoadViewModel
import com.drsakhi.app.ui.components.Avatar
import com.drsakhi.app.ui.components.EmptyState
import com.drsakhi.app.ui.components.ErrorBanner
import com.drsakhi.app.ui.components.LoadingBox
import com.drsakhi.app.ui.components.GradientButton
import com.drsakhi.app.ui.components.ScreenScaffold
import com.drsakhi.app.ui.components.SectionLabel
import com.drsakhi.app.ui.theme.Border
import com.drsakhi.app.ui.theme.Muted
import com.drsakhi.app.ui.theme.Navy

class PatientsViewModel(private val api: ClinicApi) : LoadViewModel<List<Patient>>() {
    override suspend fun fetch() = api.patients().sortedBy { it.fullName.lowercase() }

    companion object {
        /** Matches name, phone or email, like the web app's search box. */
        fun filter(patients: List<Patient>, query: String): List<Patient> {
            val q = query.trim().lowercase()
            if (q.isEmpty()) return patients
            return patients.filter {
                it.fullName.lowercase().contains(q) || it.phone.contains(q) || (it.email ?: "").lowercase().contains(q)
            }
        }
    }
}

@Composable
fun PatientsScreen(onOpen: (String) -> Unit, onAdd: () -> Unit) =
    PatientList(label = "Patient Registration", addLabel = "Register new patient", onOpen = onOpen, onAdd = onAdd)

/** Opens a patient straight on their Assessment, Session Design or Treatment Plan tab. */
@Composable
fun PatientPickerScreen(purpose: String, onPick: (String) -> Unit, onAdd: () -> Unit) =
    PatientList(label = "Select patient · $purpose", addLabel = "Register new patient", onOpen = onPick, onAdd = onAdd)

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun PatientList(label: String, addLabel: String, onOpen: (String) -> Unit, onAdd: () -> Unit) {
    val deps = LocalDeps.current
    val vm: PatientsViewModel = viewModel { PatientsViewModel(deps.api) }
    val state by vm.state.collectAsState()
    var query by rememberSaveable { mutableStateOf("") }
    LaunchedEffect(Unit) { vm.load() }

    val all = state.data
    val shown = all?.let { PatientsViewModel.filter(it, query) }.orEmpty()

    ScreenScaffold(title = null) { padding ->
        PullToRefreshBox(
            isRefreshing = state.loading && all != null,
            onRefresh = vm::load,
            modifier = Modifier.padding(padding).fillMaxSize(),
        ) {
            LazyColumn(
                Modifier.fillMaxSize(),
                contentPadding = PaddingValues(14.dp, 14.dp, 14.dp, 24.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                item {
                    SectionLabel(if (all != null) "$label · ${all.size}" else label)
                }
                item {
                    GradientButton(addLabel, onClick = onAdd, modifier = Modifier.fillMaxWidth().testTag("addPatient"))
                }
                item {
                    OutlinedTextField(
                        value = query,
                        onValueChange = { query = it },
                        placeholder = { Text("Search by name, phone or email") },
                        leadingIcon = { Icon(Icons.Default.Search, contentDescription = null) },
                        singleLine = true,
                        shape = RoundedCornerShape(12.dp),
                        colors = OutlinedTextFieldDefaults.colors(unfocusedContainerColor = Color.White, focusedContainerColor = Color.White),
                        modifier = Modifier.fillMaxWidth().testTag("search"),
                    )
                }
                item { ErrorBanner(state.error, onRetry = vm::load) }
                if (all == null && state.loading) item { LoadingBox() }
                if (all != null && shown.isEmpty()) {
                    item {
                        EmptyState(if (all.isEmpty()) "No patients yet. Register your first patient." else "No patients match your search.")
                    }
                }
                items(shown, key = { it.id }) { p -> PatientRow(p) { onOpen(p.id) } }
            }
        }
    }
}

@Composable
private fun PatientRow(p: Patient, onClick: () -> Unit) {
    Card(
        Modifier.fillMaxWidth().clickable(onClick = onClick).testTag("patient:${p.fullName}"),
        shape = RoundedCornerShape(18.dp),
        colors = CardDefaults.cardColors(containerColor = Color.White),
        elevation = CardDefaults.cardElevation(defaultElevation = 1.dp),
    ) {
        Row(Modifier.padding(12.dp), verticalAlignment = Alignment.CenterVertically) {
            Avatar(p.fullName)
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f)) {
                Text(p.fullName, fontWeight = FontWeight.SemiBold)
                val details = listOfNotNull(
                    Format.age(p.dateOfBirth)?.let { "$it yrs" },
                    p.gender.ifBlank { null },
                    p.phone.ifBlank { null },
                ).joinToString(" · ")
                Text(details.ifBlank { "Added ${Format.date(p.createdAt)}" }, color = Muted, style = MaterialTheme.typography.bodySmall)
            }
        }
    }
}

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
import com.drsakhi.app.ui.components.ScreenScaffold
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

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun PatientsScreen(onOpen: (String) -> Unit, onAdd: () -> Unit) {
    val deps = LocalDeps.current
    val vm: PatientsViewModel = viewModel { PatientsViewModel(deps.api) }
    val state by vm.state.collectAsState()
    var query by rememberSaveable { mutableStateOf("") }
    LaunchedEffect(Unit) { vm.load() }

    val all = state.data
    val shown = all?.let { PatientsViewModel.filter(it, query) }.orEmpty()

    ScreenScaffold(
        title = null,
        floatingActionButton = {
            ExtendedFloatingActionButton(
                onClick = onAdd,
                icon = { Icon(Icons.Default.PersonAdd, contentDescription = null) },
                text = { Text("New patient") },
                containerColor = Navy,
                contentColor = Color.White,
                modifier = Modifier.testTag("addPatient"),
            )
        },
    ) { padding ->
        Column(Modifier.padding(padding).fillMaxSize()) {
            Text(
                if (all != null) "Patient Registration · ${all.size} patient${if (all.size == 1) "" else "s"}" else "Patient Registration",
                fontSize = 16.sp,
                fontWeight = FontWeight.Medium,
                modifier = Modifier.padding(16.dp, 16.dp, 16.dp, 10.dp),
            )
            OutlinedTextField(
                value = query,
                onValueChange = { query = it },
                placeholder = { Text("Search by name, phone or email") },
                leadingIcon = { Icon(Icons.Default.Search, contentDescription = null) },
                singleLine = true,
                modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp).testTag("search"),
            )
            PullToRefreshBox(
                isRefreshing = state.loading && all != null,
                onRefresh = vm::load,
                modifier = Modifier.fillMaxSize(),
            ) {
                LazyColumn(
                    Modifier.fillMaxSize(),
                    contentPadding = PaddingValues(16.dp, 12.dp, 16.dp, 96.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    item { ErrorBanner(state.error, onRetry = vm::load) }
                    if (all == null && state.loading) item { LoadingBox() }
                    if (all != null && shown.isEmpty()) {
                        item {
                            EmptyState(if (all.isEmpty()) "No patients yet. Add your first patient." else "No patients match your search.")
                        }
                    }
                    items(shown, key = { it.id }) { p -> PatientRow(p) { onOpen(p.id) } }
                }
            }
        }
    }
}

@Composable
private fun PatientRow(p: Patient, onClick: () -> Unit) {
    Card(
        Modifier.fillMaxWidth().clickable(onClick = onClick).testTag("patient:${p.fullName}"),
        shape = RoundedCornerShape(12.dp),
        colors = CardDefaults.cardColors(containerColor = Color.White),
        border = androidx.compose.foundation.BorderStroke(1.dp, Border),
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

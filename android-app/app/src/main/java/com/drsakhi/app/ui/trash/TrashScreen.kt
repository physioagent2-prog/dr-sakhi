package com.drsakhi.app.ui.trash

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.lifecycle.viewmodel.compose.viewModel
import com.drsakhi.app.LocalDeps
import com.drsakhi.app.data.Appointment
import com.drsakhi.app.data.ClinicApi
import com.drsakhi.app.ui.Format
import com.drsakhi.app.ui.LoadViewModel
import com.drsakhi.app.ui.components.EmptyState
import com.drsakhi.app.ui.components.ErrorBanner
import com.drsakhi.app.ui.components.LoadingBox
import com.drsakhi.app.ui.components.ScreenScaffold
import com.drsakhi.app.ui.components.SectionCard
import com.drsakhi.app.ui.theme.Muted

class TrashViewModel(private val api: ClinicApi) : LoadViewModel<List<Appointment>>() {
    override suspend fun fetch() = api.trash()
    fun restore(id: String) = act { api.restoreAppointment(id) }
}

@Composable
fun TrashScreen(onBack: () -> Unit) {
    val deps = LocalDeps.current
    val vm: TrashViewModel = viewModel { TrashViewModel(deps.api) }
    val state by vm.state.collectAsState()
    val actionError by vm.actionError.collectAsState()
    LaunchedEffect(Unit) { vm.load() }

    ScreenScaffold(title = "Trash", onBack = onBack) { padding ->
        LazyColumn(
            Modifier.padding(padding).fillMaxSize(),
            contentPadding = PaddingValues(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            item { Text("Cancelled appointments are removed for good one hour after cancelling.", color = Muted) }
            item { ErrorBanner(state.error ?: actionError, onRetry = vm::load) }
            val data = state.data
            if (data == null && state.loading) item { LoadingBox() }
            if (data != null && data.isEmpty()) item { EmptyState("The trash is empty.") }
            if (!data.isNullOrEmpty()) {
                item {
                    SectionCard {
                        data.forEachIndexed { i, a ->
                            if (i > 0) HorizontalDivider()
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Column(Modifier.weight(1f)) {
                                    Text(a.patientName, fontWeight = FontWeight.SemiBold)
                                    Text(
                                        "${Format.date(a.date)} at ${Format.time(a.time)} · Session ${a.sessionNumber}",
                                        color = Muted,
                                        style = MaterialTheme.typography.bodySmall,
                                    )
                                }
                                OutlinedButton(onClick = { vm.restore(a.id) }, modifier = Modifier.testTag("restore:${a.id}")) {
                                    Text("Restore")
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

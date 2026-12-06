package com.drsakhi.app.ui.appointments

import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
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
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExtendedFloatingActionButton
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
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
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.viewmodel.compose.viewModel
import com.drsakhi.app.LocalDeps
import com.drsakhi.app.data.Appointment
import com.drsakhi.app.data.AppointmentStatus
import com.drsakhi.app.data.AppointmentUpdate
import com.drsakhi.app.data.ClinicApi
import com.drsakhi.app.ui.Format
import com.drsakhi.app.ui.LoadViewModel
import com.drsakhi.app.ui.components.EmptyState
import com.drsakhi.app.ui.components.ErrorBanner
import com.drsakhi.app.ui.components.LoadingBox
import com.drsakhi.app.ui.components.ScreenScaffold
import com.drsakhi.app.ui.components.SectionCard
import com.drsakhi.app.ui.components.StatusBadge
import com.drsakhi.app.ui.components.TimePill
import com.drsakhi.app.ui.theme.Muted
import com.drsakhi.app.ui.theme.Navy
import java.time.LocalDate

enum class Range(val label: String) { UPCOMING("Upcoming"), PAST("Past"), ALL("All") }

class AppointmentsViewModel(private val api: ClinicApi) : LoadViewModel<List<Appointment>>() {
    override suspend fun fetch() = api.appointments()

    fun setStatus(a: Appointment, status: String) = act { api.updateAppointment(a.id, AppointmentUpdate(status = status)) }

    companion object {
        /** Filters and groups by day, the same way the web app's appointments page does. */
        fun group(
            items: List<Appointment>,
            range: Range,
            status: String?,
            today: String = LocalDate.now().toString(),
        ): List<Pair<String, List<Appointment>>> {
            val filtered = items
                .filter { it.status != AppointmentStatus.CANCELLED }
                .filter {
                    when (range) {
                        Range.UPCOMING -> it.date >= today
                        Range.PAST -> it.date < today
                        Range.ALL -> true
                    }
                }
                .filter { status == null || it.status == status }
                .sortedWith(compareBy({ it.date }, { it.time }))
            val ordered = if (range == Range.PAST) filtered.sortedWith(compareByDescending<Appointment> { it.date }.thenBy { it.time }) else filtered
            return ordered.groupBy { it.date }.toList()
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun AppointmentsScreen(
    onOpenPatient: (String) -> Unit,
    onEdit: (String) -> Unit,
    onBook: () -> Unit,
    onTrash: () -> Unit,
) {
    val deps = LocalDeps.current
    val vm: AppointmentsViewModel = viewModel { AppointmentsViewModel(deps.api) }
    val state by vm.state.collectAsState()
    val actionError by vm.actionError.collectAsState()
    var range by rememberSaveable { mutableStateOf(Range.UPCOMING) }
    var status by rememberSaveable { mutableStateOf<String?>(null) }
    LaunchedEffect(Unit) { vm.load() }

    val today = LocalDate.now().toString()
    val groups = state.data?.let { AppointmentsViewModel.group(it, range, status, today) }

    ScreenScaffold(
        title = "Appointments",
        actions = {
            IconButton(onClick = onTrash, modifier = Modifier.testTag("openTrash")) {
                Icon(Icons.Outlined.Delete, contentDescription = "Trash")
            }
        },
        floatingActionButton = {
            ExtendedFloatingActionButton(
                onClick = onBook,
                icon = { Icon(Icons.Default.Add, contentDescription = null) },
                text = { Text("Book") },
                containerColor = Navy,
                contentColor = Color.White,
                modifier = Modifier.testTag("book"),
            )
        },
    ) { padding ->
        Column(Modifier.padding(padding).fillMaxSize()) {
            SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth().padding(horizontal = 16.dp)) {
                Range.entries.forEachIndexed { i, r ->
                    SegmentedButton(
                        selected = range == r,
                        onClick = { range = r },
                        shape = SegmentedButtonDefaults.itemShape(i, Range.entries.size),
                        modifier = Modifier.testTag("range:${r.label}"),
                    ) { Text(r.label) }
                }
            }
            Row(
                Modifier.horizontalScroll(rememberScrollState()).padding(horizontal = 16.dp, vertical = 8.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                FilterChip(selected = status == null, onClick = { status = null }, label = { Text("All statuses") })
                listOf(AppointmentStatus.PENDING, AppointmentStatus.CONFIRMED, AppointmentStatus.COMPLETED).forEach { s ->
                    FilterChip(selected = status == s, onClick = { status = if (status == s) null else s }, label = { Text(s) })
                }
            }
            PullToRefreshBox(
                isRefreshing = state.loading && state.data != null,
                onRefresh = vm::load,
                modifier = Modifier.fillMaxSize(),
            ) {
                LazyColumn(
                    Modifier.fillMaxSize(),
                    contentPadding = PaddingValues(16.dp, 4.dp, 16.dp, 96.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    item { ErrorBanner(state.error ?: actionError, onRetry = vm::load) }
                    if (groups == null && state.loading) item { LoadingBox() }
                    if (groups != null && groups.isEmpty()) item { EmptyState("No appointments here.") }
                    items(groups.orEmpty(), key = { it.first }) { (date, appts) ->
                        SectionCard(title = if (date == today) "Today · ${Format.date(date)}" else Format.date(date)) {
                            appts.forEachIndexed { i, a ->
                                if (i > 0) HorizontalDivider()
                                AppointmentRow(
                                    a,
                                    onOpenPatient = { onOpenPatient(a.patientId) },
                                    onEdit = { onEdit(a.id) },
                                    onStatus = { vm.setStatus(a, it) },
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun AppointmentRow(
    a: Appointment,
    onOpenPatient: () -> Unit,
    onEdit: () -> Unit,
    onStatus: (String) -> Unit,
) {
    Column(Modifier.fillMaxWidth().testTag("appt:${a.id}"), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            TimePill(a.time)
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f).clickable(onClick = onOpenPatient)) {
                Text(a.patientName, fontWeight = FontWeight.SemiBold)
                Text(
                    "${a.sessionType} · Session ${a.sessionNumber}" + if (a.notes.isNotBlank()) " · ${a.notes}" else "",
                    color = Muted,
                    style = MaterialTheme.typography.bodySmall,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                )
            }
            StatusBadge(a.status)
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Spacer(Modifier.weight(1f))
            when (a.status) {
                AppointmentStatus.PENDING -> OutlinedButton(onClick = { onStatus(AppointmentStatus.CONFIRMED) }, modifier = Modifier.testTag("confirm:${a.id}")) { Text("Confirm") }
                AppointmentStatus.CONFIRMED -> OutlinedButton(onClick = { onStatus(AppointmentStatus.COMPLETED) }, modifier = Modifier.testTag("complete:${a.id}")) { Text("Complete") }
            }
            TextButton(onClick = onEdit, modifier = Modifier.testTag("edit:${a.id}")) { Text("Edit") }
        }
    }
}

package com.drsakhi.app.ui.dashboard

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.sp
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.ui.graphics.Brush
import com.drsakhi.app.ui.theme.Mid
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExtendedFloatingActionButton
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.lifecycle.viewmodel.compose.viewModel
import com.drsakhi.app.LocalDeps
import com.drsakhi.app.data.Appointment
import com.drsakhi.app.data.ClinicApi
import com.drsakhi.app.data.DashboardStats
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
import com.drsakhi.app.ui.theme.Warn
import java.time.LocalDate
import java.time.LocalTime

class DashboardViewModel(private val api: ClinicApi) : LoadViewModel<DashboardStats>() {
    override suspend fun fetch() = api.dashboard()
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun DashboardScreen(
    onOpenPatient: (String) -> Unit,
    onOpenAppointment: (String) -> Unit,
    onBook: () -> Unit,
    onAllAppointments: () -> Unit,
) {
    val deps = LocalDeps.current
    val vm: DashboardViewModel = viewModel { DashboardViewModel(deps.api) }
    val state by vm.state.collectAsState()
    val user by deps.session.user.collectAsState()
    LaunchedEffect(Unit) { vm.load() }

    val title = "${Format.greeting(LocalTime.now().hour)}, ${Format.firstName(user?.fullName.orEmpty())}".trimEnd(',', ' ')

    ScreenScaffold(
        title = null,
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
        PullToRefreshBox(
            isRefreshing = state.loading && state.data != null,
            onRefresh = vm::load,
            modifier = Modifier.padding(padding).fillMaxSize(),
        ) {
            LazyColumn(
                Modifier.fillMaxSize(),
                contentPadding = androidx.compose.foundation.layout.PaddingValues(14.dp, 0.dp, 14.dp, 96.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                item {
                    WelcomeBanner("$title! Here is your clinic overview for ${Format.longDay(LocalDate.now())}.")
                }
                item { ErrorBanner(state.error, onRetry = vm::load) }
                val data = state.data
                if (data == null) {
                    if (state.loading) item { LoadingBox() }
                } else {
                    item {
                        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                                StatTile("Active Patients", data.activePatients, StatCyan, Modifier.weight(1f), sub = "${data.totalPatients} total")
                                StatTile("Pending Appointments", data.pendingAppointments, StatAmber, Modifier.weight(1f))
                            }
                            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                                StatTile("Today's Appointments", data.todayAppointments, StatGreen, Modifier.weight(1f))
                                StatTile("Sessions (Week)", data.sessionsThisWeek, StatPurple, Modifier.weight(1f))
                            }
                        }
                    }
                    item {
                        SectionCard(
                            title = "Today's schedule",
                            trailing = { TextButton(onClick = onAllAppointments) { Text("All →") } },
                        ) {
                            if (data.todaySchedule.isEmpty()) EmptyState("No confirmed appointments today.")
                            data.todaySchedule.forEachIndexed { i, a ->
                                if (i > 0) HorizontalDivider()
                                ScheduleRow(a, onClick = { onOpenPatient(a.patientId) })
                            }
                        }
                    }
                    item {
                        SectionCard(title = "Pending appointments") {
                            if (data.pending.isEmpty()) EmptyState("Nothing waiting for confirmation.")
                            data.pending.forEachIndexed { i, a ->
                                if (i > 0) HorizontalDivider()
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    Column(Modifier.weight(1f).clickable { onOpenPatient(a.patientId) }) {
                                        Text(a.patientName, fontWeight = FontWeight.SemiBold)
                                        Text(
                                            "Requested ${Format.date(a.date)} at ${Format.time(a.time)}",
                                            color = Muted,
                                            style = MaterialTheme.typography.bodySmall,
                                        )
                                    }
                                    OutlinedButton(onClick = { onOpenAppointment(a.id) }) { Text("Review") }
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private data class StatColor(val bar: Color, val number: Color)

// Colours of the four stat cards in the earlier app.
private val StatCyan = StatColor(Color(0xFF3AAECC), Color(0xFF2A7FA8))
private val StatAmber = StatColor(Color(0xFFF39C12), Color(0xFFD68910))
private val StatGreen = StatColor(Color(0xFF27AE60), Color(0xFF1E8449))
private val StatPurple = StatColor(Color(0xFF8E6CEF), Color(0xFF6C4FD1))

@Composable
private fun WelcomeBanner(text: String) {
    Text(
        text,
        color = Color.White,
        fontSize = 15.sp,
        modifier = Modifier
            .fillMaxWidth()
            .padding(top = 14.dp)
            .background(Brush.linearGradient(listOf(Navy, Mid)), RoundedCornerShape(20.dp))
            .padding(horizontal = 16.dp, vertical = 18.dp),
    )
}

@Composable
private fun StatTile(label: String, value: Int, color: StatColor, modifier: Modifier = Modifier, sub: String? = null) {
    Card(
        modifier,
        shape = RoundedCornerShape(18.dp),
        colors = CardDefaults.cardColors(containerColor = Color.White),
        elevation = CardDefaults.cardElevation(defaultElevation = 1.dp),
    ) {
      Row(Modifier.height(IntrinsicSize.Min)) {
        Box(Modifier.width(5.dp).fillMaxHeight().background(color.bar))
        Column(Modifier.weight(1f).padding(14.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            Text("$value", fontSize = 28.sp, fontWeight = FontWeight.Medium, color = color.number, modifier = Modifier.testTag("stat:$label"))
            Text(label, color = Muted, fontSize = 12.sp, textAlign = TextAlign.Center)
            if (sub != null) Text(sub, color = Muted, fontSize = 11.sp)
        }
      }
    }
}

@Composable
fun ScheduleRow(a: Appointment, onClick: () -> Unit) {
    Row(Modifier.fillMaxWidth().clickable(onClick = onClick).padding(vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        TimePill(a.time)
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            Text(a.patientName, fontWeight = FontWeight.SemiBold)
            Text("${a.sessionType} · Session ${a.sessionNumber}", color = Muted, style = MaterialTheme.typography.bodySmall)
        }
        StatusBadge(a.status)
    }
}

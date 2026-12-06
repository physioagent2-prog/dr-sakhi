package com.drsakhi.app.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.ScrollableTabRow
import androidx.compose.material3.Tab
import androidx.compose.material3.TabRowDefaults
import androidx.compose.material3.TabRowDefaults.tabIndicatorOffset
import androidx.compose.material3.Text
import androidx.compose.ui.Alignment
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.drsakhi.app.ui.components.HeaderLogo
import com.drsakhi.app.ui.theme.Border
import com.drsakhi.app.ui.theme.Cyan
import com.drsakhi.app.ui.theme.Muted
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.navigation.NavGraph.Companion.findStartDestination
import androidx.navigation.NavHostController
import androidx.navigation.NavType
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.compose.rememberNavController
import androidx.navigation.navArgument
import com.drsakhi.app.LocalDeps
import com.drsakhi.app.data.ApiException
import com.drsakhi.app.ui.account.AccountScreen
import com.drsakhi.app.ui.appointments.AppointmentFormScreen
import com.drsakhi.app.ui.appointments.AppointmentsScreen
import com.drsakhi.app.ui.assistant.AssistantScreen
import com.drsakhi.app.ui.auth.LoginScreen
import com.drsakhi.app.ui.dashboard.DashboardScreen
import com.drsakhi.app.ui.patients.PatientDetailScreen
import com.drsakhi.app.ui.patients.PatientFormScreen
import com.drsakhi.app.ui.patients.PatientsScreen
import com.drsakhi.app.ui.theme.Navy
import com.drsakhi.app.ui.trash.TrashScreen

/** Shows sign-in while nobody is signed in, and the app once someone is. */
@Composable
fun DrSakhiRoot() {
    val deps = LocalDeps.current
    val user by deps.session.user.collectAsState()

    // Refresh the saved profile on start. A rejected token signs out (handled by the API client).
    LaunchedEffect(user?.id) {
        if (user != null) {
            try {
                deps.session.updateUser(deps.api.me())
            } catch (_: ApiException) {
                // Offline or server asleep: keep the saved profile.
            }
        }
    }

    if (user == null) AuthNav() else MainNav()
}

@Composable
private fun AuthNav() = LoginScreen()

object Routes {
    const val DASHBOARD = "dashboard"
    const val PATIENTS = "patients"
    const val APPOINTMENTS = "appointments"
    const val ASSISTANT = "assistant"
    const val ACCOUNT = "account"
    const val TRASH = "trash"
    const val PATIENT = "patient/{id}"
    const val PATIENT_NEW = "patient-new"
    const val PATIENT_EDIT = "patient-edit/{id}"
    const val APPOINTMENT_NEW = "appointment-new?patientId={patientId}&next={next}"
    const val APPOINTMENT_EDIT = "appointment-edit/{id}"

    fun patient(id: String) = "patient/$id"
    fun patientEdit(id: String) = "patient-edit/$id"
    fun appointmentNew(patientId: String? = null, next: Int = 1) =
        "appointment-new?patientId=${patientId.orEmpty()}&next=$next"
    fun appointmentEdit(id: String) = "appointment-edit/$id"
}

private data class Tab(val route: String, val label: String)

// Same tab strip as the earlier app, under the navy header.
private val tabs = listOf(
    Tab(Routes.DASHBOARD, "Dashboard"),
    Tab(Routes.PATIENTS, "Registration"),
    Tab(Routes.APPOINTMENTS, "Appointments"),
    Tab(Routes.ASSISTANT, "AI Assistant"),
    Tab(Routes.TRASH, "Trash"),
)

@Composable
private fun MainNav() {
    val nav = rememberNavController()
    val entry by nav.currentBackStackEntryAsState()
    val route = entry?.destination?.route

    val user by LocalDeps.current.session.user.collectAsState()
    val showHeader = tabs.any { it.route == route } || route == Routes.ACCOUNT

    Column(Modifier.fillMaxSize()) {
        if (showHeader) {
            ClinicHeader(
                name = user?.fullName.orEmpty(),
                role = user?.role.orEmpty(),
                onAccount = { nav.switchTab(Routes.ACCOUNT) },
            )
            TabStrip(selected = route, onSelect = { nav.switchTab(it) })
        }
        NavHost(
            nav,
            startDestination = Routes.DASHBOARD,
            modifier = Modifier.weight(1f).then(
                if (showHeader) Modifier.consumeWindowInsets(WindowInsets.statusBars) else Modifier,
            ),
        ) {
            composable(Routes.DASHBOARD) {
                DashboardScreen(
                    onOpenPatient = { nav.navigate(Routes.patient(it)) },
                    onOpenAppointment = { nav.navigate(Routes.appointmentEdit(it)) },
                    onBook = { nav.navigate(Routes.appointmentNew()) },
                    onAllAppointments = { nav.switchTab(Routes.APPOINTMENTS) },
                )
            }
            composable(Routes.PATIENTS) {
                PatientsScreen(
                    onOpen = { nav.navigate(Routes.patient(it)) },
                    onAdd = { nav.navigate(Routes.PATIENT_NEW) },
                )
            }
            composable(Routes.APPOINTMENTS) {
                AppointmentsScreen(
                    onOpenPatient = { nav.navigate(Routes.patient(it)) },
                    onEdit = { nav.navigate(Routes.appointmentEdit(it)) },
                    onBook = { nav.navigate(Routes.appointmentNew()) },
                    onTrash = { nav.navigate(Routes.TRASH) },
                )
            }
            composable(Routes.ASSISTANT) { AssistantScreen() }
            composable(Routes.ACCOUNT) { AccountScreen(onTrash = { nav.navigate(Routes.TRASH) }) }
            composable(Routes.TRASH) { TrashScreen(onBack = { nav.popBackStack() }) }

            composable(Routes.PATIENT_NEW) {
                PatientFormScreen(
                    patientId = null,
                    onBack = { nav.popBackStack() },
                    onSaved = { id ->
                        nav.navigate(Routes.patient(id)) { popUpTo(Routes.PATIENT_NEW) { inclusive = true } }
                    },
                )
            }
            composable(Routes.PATIENT_EDIT, listOf(navArgument("id") { type = NavType.StringType })) {
                PatientFormScreen(
                    patientId = it.arguments?.getString("id"),
                    onBack = { nav.popBackStack() },
                    onSaved = { nav.popBackStack() },
                )
            }
            composable(Routes.PATIENT, listOf(navArgument("id") { type = NavType.StringType })) {
                val id = it.arguments?.getString("id").orEmpty()
                PatientDetailScreen(
                    patientId = id,
                    onBack = { nav.popBackStack() },
                    onEdit = { nav.navigate(Routes.patientEdit(id)) },
                    onBook = { next -> nav.navigate(Routes.appointmentNew(id, next)) },
                    onOpenAppointment = { appt -> nav.navigate(Routes.appointmentEdit(appt)) },
                )
            }
            composable(
                Routes.APPOINTMENT_NEW,
                listOf(
                    navArgument("patientId") {
                        type = NavType.StringType
                        defaultValue = ""
                    },
                    navArgument("next") {
                        type = NavType.IntType
                        defaultValue = 1
                    },
                ),
            ) {
                AppointmentFormScreen(
                    appointmentId = null,
                    patientId = it.arguments?.getString("patientId")?.takeIf { p -> p.isNotBlank() },
                    nextSession = it.arguments?.getInt("next") ?: 1,
                    onDone = { nav.popBackStack() },
                )
            }
            composable(Routes.APPOINTMENT_EDIT, listOf(navArgument("id") { type = NavType.StringType })) {
                AppointmentFormScreen(
                    appointmentId = it.arguments?.getString("id"),
                    patientId = null,
                    nextSession = 1,
                    onDone = { nav.popBackStack() },
                )
            }
        }
    }
}

/** Navy header with the clinic logo and the signed-in therapist, as in the earlier app. */
@Composable
private fun ClinicHeader(name: String, role: String, onAccount: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().background(Navy).statusBarsPadding().padding(horizontal = 14.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        HeaderLogo()
        Spacer(Modifier.width(10.dp))
        Column(Modifier.weight(1f)) {
            Text("Dr. Sakhi", color = Color.White, fontSize = 16.sp, fontWeight = FontWeight.SemiBold)
            Text("Physiotherapy Clinic", color = Color.White.copy(alpha = .7f), fontSize = 12.sp)
        }
        Column(
            Modifier.clickable(onClick = onAccount).testTag("tab:${Routes.ACCOUNT}").padding(4.dp),
            horizontalAlignment = Alignment.End,
        ) {
            Text(name, color = Color.White, fontSize = 13.sp, fontWeight = FontWeight.Medium, maxLines = 1)
            Text(role.ifBlank { "Account" }, color = Color.White.copy(alpha = .7f), fontSize = 11.sp)
        }
    }
}

@Composable
private fun TabStrip(selected: String?, onSelect: (String) -> Unit) {
    val index = tabs.indexOfFirst { it.route == selected }
    Column {
        ScrollableTabRow(
            selectedTabIndex = index.coerceAtLeast(0),
            edgePadding = 4.dp,
            containerColor = Color.White,
            contentColor = Navy,
            indicator = { positions ->
                if (index >= 0) {
                    TabRowDefaults.SecondaryIndicator(Modifier.tabIndicatorOffset(positions[index]), color = Cyan, height = 2.dp)
                }
            },
            divider = { HorizontalDivider(color = Border) },
        ) {
            tabs.forEach { tab ->
                Tab(
                    selected = tab.route == selected,
                    onClick = { onSelect(tab.route) },
                    selectedContentColor = Navy,
                    unselectedContentColor = Muted,
                    modifier = Modifier.testTag("tab:${tab.route}"),
                    text = {
                        Text(tab.label, fontSize = 13.sp, fontWeight = if (tab.route == selected) FontWeight.SemiBold else FontWeight.Normal)
                    },
                )
            }
        }
    }
}

private fun NavHostController.switchTab(route: String) {
    navigate(route) {
        popUpTo(graph.findStartDestination().id) { saveState = true }
        launchSingleTop = true
        restoreState = true
    }
}

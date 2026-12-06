package com.drsakhi.app.ui

import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.AutoAwesome
import androidx.compose.material.icons.filled.CalendarMonth
import androidx.compose.material.icons.filled.Dashboard
import androidx.compose.material.icons.filled.People
import androidx.compose.material.icons.filled.Person
import androidx.compose.material3.Icon
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.NavigationBarItemDefaults
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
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
import com.drsakhi.app.ui.auth.SignupScreen
import com.drsakhi.app.ui.dashboard.DashboardScreen
import com.drsakhi.app.ui.patients.PatientDetailScreen
import com.drsakhi.app.ui.patients.PatientFormScreen
import com.drsakhi.app.ui.patients.PatientsScreen
import com.drsakhi.app.ui.theme.CyanLight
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
private fun AuthNav() {
    val nav = rememberNavController()
    NavHost(nav, startDestination = "login") {
        composable("login") { LoginScreen(onSignup = { nav.navigate("signup") }) }
        composable("signup") { SignupScreen(onBack = { nav.popBackStack() }) }
    }
}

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

private data class Tab(val route: String, val label: String, val icon: ImageVector)

private val tabs = listOf(
    Tab(Routes.DASHBOARD, "Home", Icons.Default.Dashboard),
    Tab(Routes.PATIENTS, "Patients", Icons.Default.People),
    Tab(Routes.APPOINTMENTS, "Schedule", Icons.Default.CalendarMonth),
    Tab(Routes.ASSISTANT, "Assistant", Icons.Default.AutoAwesome),
    Tab(Routes.ACCOUNT, "Account", Icons.Default.Person),
)

@Composable
private fun MainNav() {
    val nav = rememberNavController()
    val entry by nav.currentBackStackEntryAsState()
    val route = entry?.destination?.route
    val showBar = tabs.any { it.route == route }

    Scaffold(
        contentWindowInsets = WindowInsets(0),
        bottomBar = {
            if (showBar) {
                NavigationBar(containerColor = Color.White) {
                    tabs.forEach { tab ->
                        NavigationBarItem(
                            selected = route == tab.route,
                            onClick = { nav.switchTab(tab.route) },
                            icon = { Icon(tab.icon, contentDescription = null) },
                            label = { Text(tab.label) },
                            modifier = Modifier.testTag("tab:${tab.route}"),
                            colors = NavigationBarItemDefaults.colors(
                                selectedIconColor = Navy,
                                selectedTextColor = Navy,
                                indicatorColor = CyanLight,
                            ),
                        )
                    }
                }
            }
        },
    ) { padding ->
        NavHost(
            nav,
            startDestination = Routes.DASHBOARD,
            modifier = Modifier.padding(padding).consumeWindowInsets(padding),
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

private fun NavHostController.switchTab(route: String) {
    navigate(route) {
        popUpTo(graph.findStartDestination().id) { saveState = true }
        launchSingleTop = true
        restoreState = true
    }
}

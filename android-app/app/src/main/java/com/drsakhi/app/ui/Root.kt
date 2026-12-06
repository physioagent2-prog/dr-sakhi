package com.drsakhi.app.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Assignment
import androidx.compose.material.icons.filled.Event
import androidx.compose.material.icons.filled.Home
import androidx.compose.material.icons.filled.MoreHoriz
import androidx.compose.material.icons.filled.PersonAdd
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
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
import com.drsakhi.app.ui.components.HeaderLogo
import com.drsakhi.app.ui.dashboard.DashboardScreen
import com.drsakhi.app.ui.patients.PatientDetailScreen
import com.drsakhi.app.ui.patients.PatientFormScreen
import com.drsakhi.app.ui.patients.PatientPickerScreen
import com.drsakhi.app.ui.patients.PatientsScreen
import com.drsakhi.app.ui.theme.Chip
import com.drsakhi.app.ui.theme.Cyan
import com.drsakhi.app.ui.theme.Line
import com.drsakhi.app.ui.theme.Mid
import com.drsakhi.app.ui.theme.Muted
import com.drsakhi.app.ui.theme.Navy
import com.drsakhi.app.ui.theme.TextColor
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

    if (user == null) LoginScreen() else MainNav()
}

object Routes {
    const val DASHBOARD = "dashboard"
    const val PATIENTS = "patients"
    const val APPOINTMENTS = "appointments"
    const val ASSISTANT = "assistant"
    const val ACCOUNT = "account"
    const val TRASH = "trash"
    const val PICK_ASSESS = "pick-assess"
    const val PICK_SESSION = "pick-session"
    const val PICK_PLAN = "pick-plan"
    const val PATIENT = "patient/{id}?tab={tab}"
    const val PATIENT_NEW = "patient-new"
    const val PATIENT_EDIT = "patient-edit/{id}"
    const val APPOINTMENT_NEW = "appointment-new?patientId={patientId}&next={next}"
    const val APPOINTMENT_EDIT = "appointment-edit/{id}"

    /** Patient page tabs: 0 overview, 1 assessment, 2 session design, 3 treatment plan. */
    fun patient(id: String, tab: Int = 0) = "patient/$id?tab=$tab"
    fun patientEdit(id: String) = "patient-edit/$id"
    fun appointmentNew(patientId: String? = null, next: Int = 1) =
        "appointment-new?patientId=${patientId.orEmpty()}&next=$next"
    fun appointmentEdit(id: String) = "appointment-edit/$id"
}

// The earlier app's bottom bar and "More" menu.
private data class NavItem(val route: String, val label: String, val icon: ImageVector)

private val bottomItems = listOf(
    NavItem(Routes.DASHBOARD, "Home", Icons.Default.Home),
    NavItem(Routes.PATIENTS, "Register", Icons.Default.PersonAdd),
    NavItem(Routes.PICK_ASSESS, "Assess", Icons.Default.Assignment),
    NavItem(Routes.APPOINTMENTS, "Bookings", Icons.Default.Event),
)

private data class MoreItem(val route: String, val label: String, val emoji: String)

private val moreItems = listOf(
    MoreItem(Routes.PICK_SESSION, "Session Design", "🧩"),
    MoreItem(Routes.PICK_PLAN, "Treatment Plan", "📝"),
    MoreItem(Routes.ASSISTANT, "AI Assistant", "✨"),
    MoreItem(Routes.TRASH, "Trash", "🗑️"),
    MoreItem(Routes.ACCOUNT, "Account & Clinic Setup", "🏥"),
)

private fun titleFor(route: String?): String? = when (route) {
    Routes.DASHBOARD -> "Dashboard"
    Routes.PATIENTS -> "Patient Registration"
    Routes.PICK_ASSESS -> "Assessment"
    Routes.PICK_SESSION -> "Session Design"
    Routes.PICK_PLAN -> "Treatment Plan"
    Routes.APPOINTMENTS -> "Appointments"
    Routes.ASSISTANT -> "AI Assistant"
    Routes.TRASH -> "Trash"
    Routes.ACCOUNT -> "Account"
    else -> null
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun MainNav() {
    val deps = LocalDeps.current
    val nav = rememberNavController()
    val entry by nav.currentBackStackEntryAsState()
    val current = entry?.destination?.route
    val title = titleFor(current)
    val user by deps.session.user.collectAsState()
    var moreOpen by rememberSaveable { mutableStateOf(false) }

    Column(Modifier.fillMaxSize()) {
        if (title != null) {
            AppBar(title = title, initials = Format.initials(user?.fullName.orEmpty()), onAvatar = { moreOpen = true })
        }
        NavHost(
            nav,
            startDestination = Routes.DASHBOARD,
            modifier = Modifier.weight(1f).then(
                if (title != null) {
                    Modifier.consumeWindowInsets(WindowInsets.statusBars).consumeWindowInsets(WindowInsets.navigationBars)
                } else {
                    Modifier
                },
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
            listOf(Routes.PICK_ASSESS to 1, Routes.PICK_SESSION to 2, Routes.PICK_PLAN to 3).forEach { (route, tab) ->
                composable(route) {
                    PatientPickerScreen(
                        purpose = titleFor(route).orEmpty(),
                        onPick = { id -> nav.navigate(Routes.patient(id, tab)) },
                        onAdd = { nav.navigate(Routes.PATIENT_NEW) },
                    )
                }
            }
            composable(Routes.APPOINTMENTS) {
                AppointmentsScreen(
                    onOpenPatient = { nav.navigate(Routes.patient(it)) },
                    onEdit = { nav.navigate(Routes.appointmentEdit(it)) },
                    onBook = { nav.navigate(Routes.appointmentNew()) },
                    onTrash = { nav.switchTab(Routes.TRASH) },
                )
            }
            composable(Routes.ASSISTANT) { AssistantScreen() }
            composable(Routes.ACCOUNT) { AccountScreen(onTrash = { nav.switchTab(Routes.TRASH) }) }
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
            composable(
                Routes.PATIENT,
                listOf(
                    navArgument("id") { type = NavType.StringType },
                    navArgument("tab") {
                        type = NavType.IntType
                        defaultValue = 0
                    },
                ),
            ) {
                val id = it.arguments?.getString("id").orEmpty()
                PatientDetailScreen(
                    patientId = id,
                    initialTab = it.arguments?.getInt("tab") ?: 0,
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
        if (title != null) {
            BottomBar(
                current = current,
                moreSelected = bottomItems.none { it.route == current },
                onSelect = { nav.switchTab(it) },
                onMore = { moreOpen = true },
            )
        }
    }

    if (moreOpen) {
        ModalBottomSheet(
            onDismissRequest = { moreOpen = false },
            sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
            containerColor = Color.White,
            shape = RoundedCornerShape(topStart = 24.dp, topEnd = 24.dp),
        ) {
            Column(Modifier.padding(horizontal = 16.dp).padding(bottom = 16.dp)) {
                Row(Modifier.padding(4.dp, 0.dp, 4.dp, 12.dp), verticalAlignment = Alignment.CenterVertically) {
                    Box(Modifier.size(42.dp).background(Navy, CircleShape), contentAlignment = Alignment.Center) {
                        Text(Format.initials(user?.fullName.orEmpty()), color = Color.White, fontWeight = FontWeight.Medium)
                    }
                    Spacer(Modifier.width(12.dp))
                    Column {
                        Text(user?.fullName.orEmpty(), fontSize = 15.sp, fontWeight = FontWeight.Medium, color = TextColor)
                        Text("Dr. Sakhi Physiotherapy", fontSize = 12.sp, color = Muted)
                    }
                }
                HorizontalDivider(color = Line)
                Spacer(Modifier.height(6.dp))
                moreItems.forEach { item ->
                    SheetItem(item.emoji, item.label, selected = current == item.route, tag = "more:${item.route}") {
                        moreOpen = false
                        nav.switchTab(item.route)
                    }
                }
                SheetItem("⎋", "Logout", danger = true, tag = "logout") {
                    moreOpen = false
                    deps.session.signOut()
                }
            }
        }
    }
}

/** Gradient app bar: small "Dr. Sakhi", the page title, and the initials button that opens the menu. */
@Composable
private fun AppBar(title: String, initials: String, onAvatar: () -> Unit) {
    Row(
        Modifier
            .fillMaxWidth()
            .background(Brush.linearGradient(listOf(Navy, Mid)))
            .statusBarsPadding()
            .padding(start = 14.dp, end = 14.dp, top = 10.dp, bottom = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        HeaderLogo()
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            Text("Dr. Sakhi", color = Color.White.copy(alpha = .8f), fontSize = 12.sp)
            Text(title, color = Color.White, fontSize = 19.sp, fontWeight = FontWeight.Medium, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        Box(
            Modifier.size(38.dp).background(Cyan, CircleShape).clickable(onClick = onAvatar).testTag("avatar"),
            contentAlignment = Alignment.Center,
        ) {
            Text(initials, color = Color(0xFF06222C), fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
        }
    }
}

@Composable
private fun BottomBar(current: String?, moreSelected: Boolean, onSelect: (String) -> Unit, onMore: () -> Unit) {
    Column(Modifier.fillMaxWidth().background(Color.White)) {
        HorizontalDivider(color = Line)
        Row(Modifier.fillMaxWidth().navigationBarsPadding().height(64.dp), verticalAlignment = Alignment.CenterVertically) {
            bottomItems.forEach { item ->
                BottomItem(item.label, item.icon, current == item.route, "tab:${item.route}") { onSelect(item.route) }
            }
            BottomItem("More", Icons.Default.MoreHoriz, moreSelected, "tab:more", onMore)
        }
    }
}

@Composable
private fun androidx.compose.foundation.layout.RowScope.BottomItem(
    label: String,
    icon: ImageVector,
    selected: Boolean,
    tag: String,
    onClick: () -> Unit,
) {
    Column(
        Modifier.weight(1f).clickable(onClick = onClick).testTag(tag),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(3.dp),
    ) {
        Box(
            Modifier.width(64.dp).height(30.dp).background(if (selected) Chip else Color.Transparent, RoundedCornerShape(99.dp)),
            contentAlignment = Alignment.Center,
        ) {
            Icon(icon, contentDescription = null, tint = if (selected) Mid else Muted, modifier = Modifier.size(22.dp))
        }
        Text(
            label,
            fontSize = 11.sp,
            color = if (selected) TextColor else Muted,
            fontWeight = if (selected) FontWeight.Medium else FontWeight.Normal,
        )
    }
}

@Composable
private fun SheetItem(
    emoji: String,
    label: String,
    selected: Boolean = false,
    danger: Boolean = false,
    tag: String,
    onClick: () -> Unit,
) {
    val danger1 = Color(0xFFB3261E)
    Row(
        Modifier.fillMaxWidth().clickable(onClick = onClick).padding(horizontal = 6.dp, vertical = 8.dp).testTag(tag),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(
            Modifier.size(40.dp).background(if (danger) Color(0xFFFDECEA) else Chip, RoundedCornerShape(12.dp)),
            contentAlignment = Alignment.Center,
        ) { Text(emoji, fontSize = 19.sp, color = if (danger) danger1 else Navy) }
        Spacer(Modifier.width(14.dp))
        Text(
            label,
            fontSize = 15.sp,
            color = when {
                danger -> danger1
                selected -> Mid
                else -> TextColor
            },
            fontWeight = if (selected) FontWeight.Medium else FontWeight.Normal,
        )
    }
}

private fun NavHostController.switchTab(route: String) {
    navigate(route) {
        popUpTo(graph.findStartDestination().id) { saveState = true }
        launchSingleTop = true
        restoreState = true
    }
}

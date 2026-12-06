package com.drsakhi.app.ui.account

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Logout
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material3.Button
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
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
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import androidx.lifecycle.viewmodel.compose.viewModel
import com.drsakhi.app.BuildConfig
import com.drsakhi.app.LocalDeps
import com.drsakhi.app.data.ClinicApi
import com.drsakhi.app.data.Health
import com.drsakhi.app.data.ProfileUpdate
import com.drsakhi.app.data.SessionManager
import com.drsakhi.app.data.userMessage
import com.drsakhi.app.ui.auth.PasswordField
import com.drsakhi.app.ui.auth.ServerDialog
import com.drsakhi.app.ui.components.ErrorBanner
import com.drsakhi.app.ui.components.FormField
import com.drsakhi.app.ui.components.ScreenScaffold
import com.drsakhi.app.ui.components.SectionCard
import com.drsakhi.app.ui.components.SuccessBanner
import com.drsakhi.app.ui.theme.Danger
import com.drsakhi.app.ui.theme.Muted
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

data class Message(val text: String, val ok: Boolean)

data class AccountState(
    val profileMsg: Message? = null,
    val passwordMsg: Message? = null,
    val busy: Boolean = false,
    val health: Health? = null,
    val passwordChanged: Int = 0,
)

class AccountViewModel(private val api: ClinicApi, private val session: SessionManager) : ViewModel() {
    private val _state = MutableStateFlow(AccountState())
    val state: StateFlow<AccountState> = _state.asStateFlow()

    fun loadHealth() {
        viewModelScope.launch { runCatching { api.health() }.onSuccess { h -> _state.update { it.copy(health = h) } } }
    }

    fun saveProfile(fullName: String, phone: String) {
        if (fullName.isBlank()) {
            _state.update { it.copy(profileMsg = Message("Enter your full name", false)) }
            return
        }
        viewModelScope.launch {
            _state.update { it.copy(busy = true, profileMsg = null) }
            try {
                session.updateUser(api.updateMe(ProfileUpdate(fullName.trim(), phone.trim())))
                _state.update { it.copy(busy = false, profileMsg = Message("Profile saved", true)) }
            } catch (e: Exception) {
                _state.update { it.copy(busy = false, profileMsg = Message(e.userMessage(), false)) }
            }
        }
    }

    fun changePassword(current: String, new: String) {
        if (new.length < 8 || new.none(Char::isDigit) || new.none(Char::isLetter)) {
            _state.update { it.copy(passwordMsg = Message("New password needs 8+ characters with a letter and a number", false)) }
            return
        }
        viewModelScope.launch {
            _state.update { it.copy(busy = true, passwordMsg = null) }
            try {
                api.changePassword(current, new)
                _state.update {
                    it.copy(busy = false, passwordMsg = Message("Password changed", true), passwordChanged = it.passwordChanged + 1)
                }
            } catch (e: Exception) {
                _state.update { it.copy(busy = false, passwordMsg = Message(e.userMessage(), false)) }
            }
        }
    }

    fun signOut() = session.signOut()
}

@Composable
fun AccountScreen(onTrash: () -> Unit) {
    val deps = LocalDeps.current
    val vm: AccountViewModel = viewModel { AccountViewModel(deps.api, deps.session) }
    val state by vm.state.collectAsState()
    val user by deps.session.user.collectAsState()
    var name by rememberSaveable { mutableStateOf(user?.fullName.orEmpty()) }
    var phone by rememberSaveable { mutableStateOf(user?.phone.orEmpty()) }
    var current by rememberSaveable { mutableStateOf("") }
    var next by rememberSaveable { mutableStateOf("") }
    var serverDialog by rememberSaveable { mutableStateOf(false) }
    LaunchedEffect(Unit) { vm.loadHealth() }
    LaunchedEffect(state.passwordChanged) {
        current = ""
        next = ""
    }

    ScreenScaffold(title = "Account") { padding ->
        Column(
            Modifier.padding(padding).imePadding().fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Text(user?.email.orEmpty(), color = Muted)
            SectionCard(title = "Profile") {
                FormField("Full name", name, { name = it }, Modifier.testTag("profileName"))
                FormField("Phone", phone, { phone = it }, keyboardType = KeyboardType.Phone)
                state.profileMsg?.let { if (it.ok) SuccessBanner(it.text) else ErrorBanner(it.text) }
                Button(onClick = { vm.saveProfile(name, phone) }, enabled = !state.busy, modifier = Modifier.fillMaxWidth().testTag("saveProfile")) {
                    Text("Save profile")
                }
            }
            SectionCard(title = "Change password") {
                PasswordField(current, { current = it }, "Current password")
                PasswordField(next, { next = it }, "New password")
                Text("At least 8 characters with a letter and a number", color = Muted, style = MaterialTheme.typography.bodySmall)
                state.passwordMsg?.let { if (it.ok) SuccessBanner(it.text) else ErrorBanner(it.text) }
                Button(onClick = { vm.changePassword(current, next) }, enabled = !state.busy, modifier = Modifier.fillMaxWidth()) {
                    Text("Change password")
                }
            }
            OutlinedButton(onClick = onTrash, modifier = Modifier.fillMaxWidth()) {
                Icon(Icons.Outlined.Delete, contentDescription = null)
                Text("Trash (cancelled appointments)")
            }
            OutlinedButton(onClick = vm::signOut, modifier = Modifier.fillMaxWidth().testTag("signOut")) {
                Icon(Icons.AutoMirrored.Filled.Logout, contentDescription = null, tint = Danger)
                Text("Sign out", color = Danger)
            }
            val h = state.health
            Text(
                buildString {
                    append("App ${BuildConfig.VERSION_NAME}")
                    if (h != null) append(" · Server ${h.version} · ${h.environment} environment")
                },
                color = Muted,
                style = MaterialTheme.typography.bodySmall,
            )
            Text(
                "Server: ${deps.session.serverUrl}",
                color = Muted,
                style = MaterialTheme.typography.bodySmall,
                modifier = Modifier.padding(bottom = 4.dp),
            )
            OutlinedButton(onClick = { serverDialog = true }) { Text("Change server") }
        }
    }

    if (serverDialog) {
        ServerDialog(
            current = deps.session.serverUrl,
            onSave = {
                deps.session.setServerUrl(it)
                serverDialog = false
                // A token from one server is not valid on another.
                vm.signOut()
            },
            onDismiss = { serverDialog = false },
        )
    }
}

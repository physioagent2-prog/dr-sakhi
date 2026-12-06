package com.drsakhi.app.ui.auth

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Visibility
import androidx.compose.material.icons.filled.VisibilityOff
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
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
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.dp
import androidx.lifecycle.viewmodel.compose.viewModel
import com.drsakhi.app.LocalDeps
import com.drsakhi.app.ui.components.ErrorBanner
import com.drsakhi.app.ui.components.ScreenScaffold
import com.drsakhi.app.ui.theme.Cyan
import com.drsakhi.app.ui.theme.Muted
import com.drsakhi.app.ui.theme.Navy

@Composable
private fun authViewModel(): AuthViewModel {
    val deps = LocalDeps.current
    return viewModel { AuthViewModel(deps.api, deps.session) }
}

@Composable
fun BrandMark(size: Int = 56) {
    Box(
        Modifier.size(size.dp).background(Navy, RoundedCornerShape(14.dp)),
        contentAlignment = Alignment.Center,
    ) {
        Text("DS", color = Color.White, fontWeight = FontWeight.Bold, style = MaterialTheme.typography.titleLarge)
    }
}

@Composable
fun LoginScreen(onSignup: () -> Unit) {
    val vm = authViewModel()
    val state by vm.state.collectAsState()
    val deps = LocalDeps.current
    var email by rememberSaveable { mutableStateOf("") }
    var password by rememberSaveable { mutableStateOf("") }
    var serverDialog by rememberSaveable { mutableStateOf(false) }

    Box(
        Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background).systemBarsPadding().imePadding(),
        contentAlignment = Alignment.Center,
    ) {
        Column(
            Modifier.widthIn(max = 420.dp).fillMaxWidth().verticalScroll(rememberScrollState()).padding(24.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            BrandMark()
            Text("Dr. Sakhi", style = MaterialTheme.typography.headlineMedium, color = Navy)
            Text("Sign in to your physio clinic", color = Muted)
            Spacer(Modifier.height(4.dp))
            OutlinedTextField(
                value = email,
                onValueChange = { email = it },
                label = { Text("Email") },
                singleLine = true,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email, imeAction = ImeAction.Next),
                modifier = Modifier.fillMaxWidth().testTag("email"),
            )
            PasswordField(password, { password = it }, "Password", Modifier.testTag("password"))
            ErrorBanner(state.error)
            Button(
                onClick = { vm.login(email, password) },
                enabled = !state.busy,
                modifier = Modifier.fillMaxWidth().height(48.dp).testTag("signIn"),
            ) {
                if (state.busy) CircularProgressIndicator(Modifier.size(20.dp), color = Color.White, strokeWidth = 2.dp)
                else Text("Sign in")
            }
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("New here?", color = Muted)
                TextButton(onClick = onSignup, modifier = Modifier.testTag("goSignup")) { Text("Create an account") }
            }
            TextButton(onClick = { serverDialog = true }) {
                Text(
                    if (deps.session.usingDefaultServer) "Server: default" else "Server: ${deps.session.serverUrl}",
                    color = Muted,
                    style = MaterialTheme.typography.bodySmall,
                )
            }
        }
    }

    if (serverDialog) {
        ServerDialog(
            current = deps.session.serverUrl,
            onSave = {
                deps.session.setServerUrl(it)
                serverDialog = false
            },
            onDismiss = { serverDialog = false },
        )
    }
}

@Composable
fun SignupScreen(onBack: () -> Unit) {
    val vm = authViewModel()
    val state by vm.state.collectAsState()
    var name by rememberSaveable { mutableStateOf("") }
    var email by rememberSaveable { mutableStateOf("") }
    var phone by rememberSaveable { mutableStateOf("") }
    var password by rememberSaveable { mutableStateOf("") }

    ScreenScaffold(title = "Create account", onBack = onBack) { padding ->
        Column(
            Modifier.padding(padding).imePadding().fillMaxSize().verticalScroll(rememberScrollState()).padding(24.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            OutlinedTextField(name, { name = it }, label = { Text("Full name") }, singleLine = true, modifier = Modifier.fillMaxWidth().testTag("name"))
            OutlinedTextField(
                email, { email = it }, label = { Text("Email") }, singleLine = true,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email),
                modifier = Modifier.fillMaxWidth().testTag("email"),
            )
            OutlinedTextField(
                phone, { phone = it }, label = { Text("Phone (optional)") }, singleLine = true,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Phone),
                modifier = Modifier.fillMaxWidth(),
            )
            PasswordField(password, { password = it }, "Password", Modifier.testTag("password"))
            Text("At least 8 characters with a letter and a number", color = Muted, style = MaterialTheme.typography.bodySmall)
            ErrorBanner(state.error)
            Button(
                onClick = { vm.signup(name, email, phone, password) },
                enabled = !state.busy,
                modifier = Modifier.fillMaxWidth().height(48.dp).testTag("createAccount"),
            ) {
                if (state.busy) CircularProgressIndicator(Modifier.size(20.dp), color = Color.White, strokeWidth = 2.dp)
                else Text("Create account")
            }
        }
    }
}

@Composable
fun PasswordField(value: String, onChange: (String) -> Unit, label: String, modifier: Modifier = Modifier) {
    var visible by rememberSaveable { mutableStateOf(false) }
    OutlinedTextField(
        value = value,
        onValueChange = onChange,
        label = { Text(label) },
        singleLine = true,
        visualTransformation = if (visible) VisualTransformation.None else PasswordVisualTransformation(),
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
        trailingIcon = {
            IconButton(onClick = { visible = !visible }) {
                Icon(
                    if (visible) Icons.Default.VisibilityOff else Icons.Default.Visibility,
                    contentDescription = if (visible) "Hide password" else "Show password",
                )
            }
        },
        modifier = modifier.fillMaxWidth(),
    )
}

/** Lets the clinic point the app at another server, for example production. */
@Composable
fun ServerDialog(current: String, onSave: (String?) -> Unit, onDismiss: () -> Unit) {
    var url by rememberSaveable { mutableStateOf(current) }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Server address") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("Only change this if the clinic gave you a different address.", color = Muted)
                OutlinedTextField(
                    url, { url = it }, singleLine = true, label = { Text("https://…") },
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri),
                    modifier = Modifier.fillMaxWidth().testTag("serverUrl"),
                )
            }
        },
        confirmButton = { TextButton(onClick = { onSave(url) }) { Text("Save") } },
        dismissButton = {
            Row {
                TextButton(onClick = { onSave(null) }) { Text("Use default", color = Cyan) }
                TextButton(onClick = onDismiss) { Text("Cancel") }
            }
        },
    )
}

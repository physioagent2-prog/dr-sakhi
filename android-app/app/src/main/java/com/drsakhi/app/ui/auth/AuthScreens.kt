package com.drsakhi.app.ui.auth

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.material.icons.filled.Email
import androidx.compose.material.icons.filled.Lock
import androidx.compose.material.icons.filled.Person
import androidx.compose.material.icons.filled.Phone
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.unit.sp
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
import com.drsakhi.app.ui.components.GradientButton
import com.drsakhi.app.ui.components.LogoMark
import com.drsakhi.app.ui.theme.Mid
import com.drsakhi.app.ui.theme.SurfaceSoft
import com.drsakhi.app.ui.theme.Cyan
import com.drsakhi.app.ui.theme.Muted
import com.drsakhi.app.ui.theme.Navy

@Composable
private fun authViewModel(): AuthViewModel {
    val deps = LocalDeps.current
    return viewModel { AuthViewModel(deps.api, deps.session) }
}

/** Sign in and create account on one screen, laid out like the earlier Android app. */
@Composable
fun LoginScreen() {
    val vm = authViewModel()
    val state by vm.state.collectAsState()
    val deps = LocalDeps.current
    var signUp by rememberSaveable { mutableStateOf(false) }
    var name by rememberSaveable { mutableStateOf("") }
    var phone by rememberSaveable { mutableStateOf("") }
    var email by rememberSaveable { mutableStateOf("") }
    var password by rememberSaveable { mutableStateOf("") }
    var serverDialog by rememberSaveable { mutableStateOf(false) }

    Column(
        Modifier
            .fillMaxSize()
            .background(SurfaceSoft)
            .verticalScroll(rememberScrollState())
            .imePadding(),
    ) {
        // Gradient header with a wave at the bottom.
        Box(Modifier.fillMaxWidth().height(275.dp).background(Brush.linearGradient(listOf(Navy, Mid, Cyan)))) {
            Column(Modifier.fillMaxWidth().statusBarsPadding().padding(start = 28.dp, end = 28.dp, top = 30.dp)) {
                LogoMark()
                Spacer(Modifier.height(20.dp))
                Text("Dr. Sakhi", color = Color.White, fontSize = 30.sp, fontWeight = FontWeight.Bold)
                Text("Physiotherapy Clinic", color = Color.White, fontSize = 21.sp, fontWeight = FontWeight.SemiBold)
                Spacer(Modifier.height(7.dp))
                Text("Move Better. Live Better.", color = Color.White.copy(alpha = .85f), fontSize = 14.sp, letterSpacing = .3.sp)
            }
            Canvas(Modifier.fillMaxWidth().height(40.dp).align(Alignment.BottomCenter)) {
                val wave = Path().apply {
                    moveTo(0f, size.height * .42f)
                    cubicTo(size.width * .24f, size.height * 1.25f, size.width * .62f, -size.height * .2f, size.width, size.height * .48f)
                    lineTo(size.width, size.height)
                    lineTo(0f, size.height)
                    close()
                }
                drawPath(wave, SurfaceSoft)
            }
        }

        Card(
            Modifier.fillMaxWidth().padding(horizontal = 20.dp).offset(y = (-15).dp),
            shape = RoundedCornerShape(26.dp),
            colors = CardDefaults.cardColors(containerColor = Color.White),
            elevation = CardDefaults.cardElevation(defaultElevation = 9.dp),
        ) {
            Column(Modifier.padding(horizontal = 22.dp, vertical = 26.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
                Column {
                    Text(if (signUp) "Create Account" else "Welcome Back", fontSize = 24.sp, fontWeight = FontWeight.Bold, color = Navy)
                    Spacer(Modifier.height(5.dp))
                    Text(
                        if (signUp) "Register your clinic practitioner account." else "Sign in with your registered email and password.",
                        color = Muted,
                        fontSize = 13.sp,
                    )
                }
                if (signUp) {
                    IconField(name, { name = it; vm.clearError() }, "Full Name", Icons.Default.Person, Modifier.testTag("name"))
                    IconField(phone, { phone = it; vm.clearError() }, "Phone Number", Icons.Default.Phone, keyboardType = KeyboardType.Phone)
                }
                IconField(email, { email = it; vm.clearError() }, "Email Address", Icons.Default.Email, Modifier.testTag("email"), KeyboardType.Email)
                PasswordField(password, { password = it; vm.clearError() }, "Password", Modifier.testTag("password"))
                if (signUp) Text("At least 8 characters with a letter and a number", color = Muted, fontSize = 12.sp)
                state.error?.let { Text(it, color = MaterialTheme.colorScheme.error, fontSize = 12.sp, modifier = Modifier.testTag("error")) }
                GradientButton(
                    text = if (signUp) "Sign Up" else "Sign In",
                    loading = state.busy,
                    onClick = { if (signUp) vm.signup(name, email, phone, password) else vm.login(email, password) },
                    modifier = Modifier.fillMaxWidth().testTag(if (signUp) "createAccount" else "signIn"),
                )
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.Center, verticalAlignment = Alignment.CenterVertically) {
                    Text(if (signUp) "Already have an account?" else "Don't have an account?", color = Muted, fontSize = 13.sp)
                    TextButton(
                        onClick = {
                            signUp = !signUp
                            vm.clearError()
                        },
                        enabled = !state.busy,
                        modifier = Modifier.testTag(if (signUp) "goSignIn" else "goSignup"),
                    ) { Text(if (signUp) "Sign In" else "Sign Up", color = Mid, fontWeight = FontWeight.Bold, fontSize = 13.sp) }
                }
                TextButton(onClick = { serverDialog = true }, modifier = Modifier.align(Alignment.CenterHorizontally)) {
                    Text(
                        if (deps.session.usingDefaultServer) "Server: default" else "Server: ${deps.session.serverUrl}",
                        color = Muted,
                        fontSize = 11.sp,
                    )
                }
            }
        }
        Spacer(Modifier.navigationBarsPadding().height(16.dp))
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
private fun IconField(
    value: String,
    onChange: (String) -> Unit,
    label: String,
    icon: ImageVector,
    modifier: Modifier = Modifier,
    keyboardType: KeyboardType = KeyboardType.Text,
) {
    OutlinedTextField(
        value = value,
        onValueChange = onChange,
        label = { Text(label) },
        leadingIcon = { Icon(icon, contentDescription = null, tint = Mid) },
        singleLine = true,
        shape = RoundedCornerShape(14.dp),
        keyboardOptions = KeyboardOptions(keyboardType = keyboardType, imeAction = ImeAction.Next),
        modifier = modifier.fillMaxWidth(),
    )
}

@Composable
fun PasswordField(value: String, onChange: (String) -> Unit, label: String, modifier: Modifier = Modifier) {
    var visible by rememberSaveable { mutableStateOf(false) }
    OutlinedTextField(
        value = value,
        onValueChange = onChange,
        label = { Text(label) },
        leadingIcon = { Icon(Icons.Default.Lock, contentDescription = null, tint = Mid) },
        shape = RoundedCornerShape(14.dp),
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

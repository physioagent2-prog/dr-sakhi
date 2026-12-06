package com.movebetter.physio.ui.login

import android.app.Activity
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.slideInVertically
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ArrowBack
import androidx.compose.material.icons.filled.Business
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.Email
import androidx.compose.material.icons.filled.Lock
import androidx.compose.material.icons.filled.Person
import androidx.compose.material.icons.filled.Phone
import androidx.compose.material.icons.filled.RadioButtonUnchecked
import androidx.compose.material.icons.filled.Visibility
import androidx.compose.material.icons.filled.VisibilityOff
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.movebetter.physio.ui.components.GradientButton
import com.movebetter.physio.ui.components.LogoMark
import com.movebetter.physio.ui.theme.*

@Composable
fun LoginScreen(
    state: AuthUiState,
    onSignIn: (email: String, password: String) -> Unit,
    onSignUp: (fullName: String, phone: String, clinicName: String, email: String, password: String, confirm: String) -> Unit,
    onGoogleSignInClick: (Activity) -> Unit,
    onGoogleSignInError: (String) -> Unit,
    onResendVerification: (email: String) -> Unit,
    onForgotPassword: (email: String) -> Unit,
    onShowScreen: (AuthScreen) -> Unit,
    onEmailEdited: () -> Unit,
    onClear: () -> Unit
) {
    var fullName by rememberSaveable { mutableStateOf("") }
    var phone by rememberSaveable { mutableStateOf("") }
    var clinicName by rememberSaveable { mutableStateOf("") }
    var email by rememberSaveable { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    var confirm by remember { mutableStateOf("") }
    var passwordVisible by remember { mutableStateOf(false) }
    val isSignUpMode = state.screen == AuthScreen.SignUp

    // After the verify link is clicked the app returns here with the email filled in (shown green).
    LaunchedEffect(state.prefillEmail) {
        if (state.prefillEmail.isNotBlank()) email = state.prefillEmail
    }
    LaunchedEffect(state.screen) {
        password = ""
        confirm = ""
    }

    val context = LocalContext.current
    val scroll = rememberScrollState()

    Box(
        Modifier
            .fillMaxSize()
            .background(SurfaceSoft)
            .windowInsetsPadding(WindowInsets.safeDrawing)
    ) {
        Column(
            Modifier
                .fillMaxSize()
                .verticalScroll(scroll)
                .imePadding()
        ) {
            Box(
                Modifier
                    .fillMaxWidth()
                    .height(275.dp)
                    .background(Brush.linearGradient(listOf(Navy, MidBlue, Cyan)))
            ) {
                Column(
                    Modifier
                        .fillMaxWidth()
                        .padding(start = 28.dp, end = 28.dp, top = 42.dp),
                    horizontalAlignment = Alignment.Start
                ) {
                    LogoMark()
                    Spacer(Modifier.height(20.dp))
                    Text("Move Better", color = White, fontSize = 30.sp, fontWeight = FontWeight.Bold)
                    Text("Physiotherapy Clinic", color = White, fontSize = 21.sp, fontWeight = FontWeight.SemiBold)
                    Spacer(Modifier.height(7.dp))
                    Text(
                        "Move Better. Live Better.",
                        color = White.copy(alpha = .85f),
                        fontSize = 14.sp,
                        letterSpacing = .3.sp
                    )
                }
                androidx.compose.foundation.Canvas(
                    Modifier
                        .fillMaxWidth()
                        .height(40.dp)
                        .align(Alignment.BottomCenter)
                ) {
                    val p = androidx.compose.ui.graphics.Path().apply {
                        moveTo(0f, size.height * .42f)
                        cubicTo(
                            size.width * .24f, size.height * 1.25f,
                            size.width * .62f, -size.height * .2f,
                            size.width, size.height * .48f
                        )
                        lineTo(size.width, size.height)
                        lineTo(0f, size.height)
                        close()
                    }
                    drawPath(p, SurfaceSoft)
                }
            }

            AnimatedVisibility(
                visible = true,
                enter = fadeIn() + slideInVertically(initialOffsetY = { it / 7 })
            ) {
                Card(
                    Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 20.dp)
                        .offset(y = (-15).dp),
                    shape = RoundedCornerShape(26.dp),
                    colors = CardDefaults.cardColors(containerColor = White),
                    elevation = CardDefaults.cardElevation(defaultElevation = 9.dp)
                ) {
                    Column(Modifier.padding(horizontal = 22.dp, vertical = 26.dp)) {
                        when (state.screen) {
                            AuthScreen.VerifyWait -> VerifyWaitPage(
                                state = state,
                                onResend = { onResendVerification(state.pendingEmail) },
                                onBack = { onShowScreen(AuthScreen.SignIn) }
                            )
                            AuthScreen.ForgotChoose -> ForgotChoosePage(
                                onEmail = { onShowScreen(AuthScreen.ForgotEmail) },
                                onBack = { onShowScreen(AuthScreen.SignIn) }
                            )
                            AuthScreen.ForgotEmail -> {
                                PageTitle(
                                    "Reset with email",
                                    "Enter your account email. We'll send you a link to set a new password.",
                                    onBack = { onShowScreen(AuthScreen.ForgotChoose) }
                                )
                                EmailField(email, state, onChange = { email = it; onEmailEdited() })
                                Messages(state)
                                Spacer(Modifier.height(16.dp))
                                GradientButton(
                                    text = "Send reset link",
                                    loading = state.busy,
                                    enabled = email.isNotBlank(),
                                    onClick = { onForgotPassword(email) },
                                    modifier = Modifier.fillMaxWidth()
                                )
                            }
                            AuthScreen.ForgotSent -> ForgotSentPage(
                                state = state,
                                onResend = { onForgotPassword(state.pendingEmail) },
                                onBack = { onShowScreen(AuthScreen.SignIn) }
                            )
                            AuthScreen.SignIn, AuthScreen.SignUp -> {
                        Text(
                            if (isSignUpMode) "Create Account" else "Welcome Back",
                            fontSize = 24.sp,
                            fontWeight = FontWeight.Bold,
                            color = Navy
                        )
                        Spacer(Modifier.height(5.dp))
                        Text(
                            if (isSignUpMode) "Register your clinic practitioner account."
                            else "Sign in with your registered email and password.",
                            color = Muted,
                            fontSize = 13.sp
                        )
                        Spacer(Modifier.height(20.dp))

                        if (isSignUpMode) {
                            OutlinedTextField(
                                value = fullName,
                                onValueChange = { fullName = it; onClear() },
                                modifier = Modifier.fillMaxWidth(),
                                label = { Text("Full Name") },
                                leadingIcon = { Icon(Icons.Default.Person, null, tint = MidBlue) },
                                singleLine = true,
                                shape = RoundedCornerShape(14.dp),
                                keyboardOptions = KeyboardOptions(
                                    capitalization = KeyboardCapitalization.Words,
                                    keyboardType = KeyboardType.Text
                                ),
                                colors = fieldColors(),
                                enabled = !state.busy
                            )
                            Spacer(Modifier.height(14.dp))

                            OutlinedTextField(
                                value = phone,
                                onValueChange = { phone = it; onClear() },
                                modifier = Modifier.fillMaxWidth(),
                                label = { Text("Phone Number") },
                                leadingIcon = { Icon(Icons.Default.Phone, null, tint = MidBlue) },
                                singleLine = true,
                                shape = RoundedCornerShape(14.dp),
                                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Phone),
                                colors = fieldColors(),
                                enabled = !state.busy
                            )
                            Spacer(Modifier.height(14.dp))

                            OutlinedTextField(
                                value = clinicName,
                                onValueChange = { clinicName = it; onClear() },
                                modifier = Modifier.fillMaxWidth(),
                                label = { Text("Clinic Name") },
                                leadingIcon = { Icon(Icons.Default.Business, null, tint = MidBlue) },
                                singleLine = true,
                                shape = RoundedCornerShape(14.dp),
                                keyboardOptions = KeyboardOptions(
                                    capitalization = KeyboardCapitalization.Words,
                                    keyboardType = KeyboardType.Text
                                ),
                                colors = fieldColors(),
                                enabled = !state.busy
                            )
                            Spacer(Modifier.height(14.dp))
                        }

                        EmailField(email, state, onChange = { email = it; onEmailEdited() })
                        Spacer(Modifier.height(14.dp))

                        PasswordField(
                            value = password,
                            label = "Password",
                            visible = passwordVisible,
                            onToggle = { passwordVisible = !passwordVisible },
                            enabled = !state.busy,
                            onChange = { password = it; onClear() }
                        )

                        if (isSignUpMode) {
                            Spacer(Modifier.height(14.dp))
                            PasswordField(
                                value = confirm,
                                label = "Confirm Password",
                                visible = passwordVisible,
                                onToggle = { passwordVisible = !passwordVisible },
                                enabled = !state.busy,
                                onChange = { confirm = it; onClear() }
                            )
                            Spacer(Modifier.height(10.dp))
                            PasswordChecklist(PasswordRules.check(password, confirm))
                        } else {
                            Row(
                                Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.End
                            ) {
                                TextButton(
                                    onClick = { onShowScreen(AuthScreen.ForgotChoose) },
                                    enabled = !state.busy,
                                    contentPadding = PaddingValues(horizontal = 4.dp, vertical = 2.dp)
                                ) {
                                    Text(
                                        "Forgot Password?",
                                        color = MidBlue,
                                        fontSize = 12.sp,
                                        fontWeight = FontWeight.SemiBold
                                    )
                                }
                            }
                        }

                        Messages(state)
                        if (!isSignUpMode && state.unverified) {
                            TextButton(
                                onClick = { onResendVerification(email) },
                                enabled = !state.busy,
                                contentPadding = PaddingValues(horizontal = 4.dp, vertical = 2.dp)
                            ) {
                                Text("Resend link", color = Cyan, fontSize = 13.sp, fontWeight = FontWeight.Bold)
                            }
                        }

                        Spacer(Modifier.height(16.dp))
                        GradientButton(
                            text = if (isSignUpMode) "Create Account" else "Sign In",
                            loading = state.busy,
                            enabled = email.isNotBlank() && password.isNotBlank() &&
                                    (!isSignUpMode || (fullName.isNotBlank() && phone.isNotBlank() &&
                                            clinicName.isNotBlank() && PasswordRules.allMet(password, confirm))),
                            onClick = {
                                if (isSignUpMode) {
                                    onSignUp(fullName, phone, clinicName, email, password, confirm)
                                } else {
                                    onSignIn(email, password)
                                }
                            },
                            modifier = Modifier.fillMaxWidth()
                        )

                        if (!isSignUpMode) {
                            Spacer(Modifier.height(14.dp))
                            Row(
                                Modifier.fillMaxWidth(),
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                HorizontalDivider(Modifier.weight(1f), color = Color(0xFFE2E8F0))
                                Text(
                                    "  OR  ",
                                    color = Muted,
                                    fontSize = 11.sp,
                                    fontWeight = FontWeight.SemiBold
                                )
                                HorizontalDivider(Modifier.weight(1f), color = Color(0xFFE2E8F0))
                            }
                            Spacer(Modifier.height(14.dp))

                            OutlinedButton(
                                onClick = {
                                    onClear()
                                    val activity = context as? Activity
                                    if (activity != null) {
                                        onGoogleSignInClick(activity)
                                    } else {
                                        onGoogleSignInError("Unable to start Google Sign-In.")
                                    }
                                },
                                enabled = !state.busy,
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .height(50.dp),
                                shape = RoundedCornerShape(14.dp),
                                border = BorderStroke(1.dp, Color(0xFFCBD5E1)),
                                colors = ButtonDefaults.outlinedButtonColors(
                                    containerColor = White,
                                    contentColor = Navy
                                )
                            ) {
                                Text(
                                    "G",
                                    color = Color(0xFF4285F4),
                                    fontWeight = FontWeight.ExtraBold,
                                    fontSize = 18.sp
                                )
                                Spacer(Modifier.width(10.dp))
                                Text(
                                    "Continue with Google",
                                    fontSize = 14.sp,
                                    fontWeight = FontWeight.SemiBold
                                )
                            }
                        }

                        Spacer(Modifier.height(12.dp))
                        Row(
                            Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.Center,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Text(
                                if (isSignUpMode) "Already have an account?" else "Don't have an account?",
                                color = Muted,
                                fontSize = 13.sp
                            )
                            TextButton(
                                onClick = {
                                    onShowScreen(if (isSignUpMode) AuthScreen.SignIn else AuthScreen.SignUp)
                                },
                                enabled = !state.busy
                            ) {
                                Text(
                                    if (isSignUpMode) "Sign In" else "Sign Up",
                                    color = MidBlue,
                                    fontWeight = FontWeight.Bold,
                                    fontSize = 13.sp
                                )
                            }
                        }
                            }
                        }

                        Spacer(Modifier.height(4.dp))
                        Text(
                            "Secured by Amazon Web Services",
                            color = Muted,
                            fontSize = 11.sp,
                            modifier = Modifier.align(Alignment.CenterHorizontally)
                        )
                    }
                }
            }

            Text(
                "MOVE BETTER  •  LIVE BETTER",
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(top = 0.dp, bottom = 22.dp),
                color = Muted.copy(alpha = .75f),
                fontSize = 10.sp,
                letterSpacing = 1.5.sp,
                textAlign = TextAlign.Center
            )
        }
    }
}

@Composable
private fun fieldColors() = OutlinedTextFieldDefaults.colors(
    focusedBorderColor = Cyan,
    focusedLabelColor = MidBlue,
    cursorColor = Cyan,
    unfocusedBorderColor = Color(0xFFD9E4EA),
    focusedContainerColor = White,
    unfocusedContainerColor = White
)
private val Success = Color(0xFF16A34A)

@Composable
private fun PageTitle(title: String, subtitle: String, onBack: () -> Unit) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        IconButton(onClick = onBack, modifier = Modifier.size(36.dp)) {
            Icon(Icons.Default.ArrowBack, contentDescription = "Back", tint = Navy)
        }
        Spacer(Modifier.width(4.dp))
        Text(title, fontSize = 22.sp, fontWeight = FontWeight.Bold, color = Navy)
    }
    Spacer(Modifier.height(6.dp))
    Text(subtitle, color = Muted, fontSize = 13.sp)
    Spacer(Modifier.height(18.dp))
}

/** Email field: red with a message when the address is wrong, green once it is verified. */
@Composable
private fun EmailField(value: String, state: AuthUiState, onChange: (String) -> Unit) {
    val verified = state.emailVerified && value.trim().equals(state.prefillEmail, ignoreCase = true)
    val bad = state.emailError != null || state.unverified
    val green = OutlinedTextFieldDefaults.colors(
        focusedBorderColor = Success, unfocusedBorderColor = Success, focusedLabelColor = Success,
        unfocusedLabelColor = Success, cursorColor = Success,
        focusedContainerColor = White, unfocusedContainerColor = White
    )
    OutlinedTextField(
        value = value,
        onValueChange = onChange,
        modifier = Modifier.fillMaxWidth(),
        label = { Text("Email Address") },
        leadingIcon = { Icon(Icons.Default.Email, null, tint = if (verified) Success else MidBlue) },
        trailingIcon = if (verified) {
            { Icon(Icons.Default.CheckCircle, contentDescription = "Verified", tint = Success) }
        } else null,
        isError = bad,
        supportingText = when {
            state.emailError != null -> { { Text(state.emailError) } }
            state.unverified -> { { Text("Email not verified") } }
            verified -> { { Text("Email verified", color = Success) } }
            else -> null
        },
        singleLine = true,
        shape = RoundedCornerShape(14.dp),
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email),
        colors = if (verified) green else fieldColors(),
        enabled = !state.busy
    )
}

@Composable
private fun PasswordField(
    value: String,
    label: String,
    visible: Boolean,
    onToggle: () -> Unit,
    enabled: Boolean,
    onChange: (String) -> Unit
) {
    OutlinedTextField(
        value = value,
        onValueChange = onChange,
        modifier = Modifier.fillMaxWidth(),
        label = { Text(label) },
        leadingIcon = { Icon(Icons.Default.Lock, null, tint = MidBlue) },
        trailingIcon = {
            IconButton(onClick = onToggle) {
                Icon(
                    if (visible) Icons.Default.VisibilityOff else Icons.Default.Visibility,
                    contentDescription = if (visible) "Hide password" else "Show password",
                    tint = Muted
                )
            }
        },
        visualTransformation = if (visible) VisualTransformation.None else PasswordVisualTransformation(),
        singleLine = true,
        shape = RoundedCornerShape(14.dp),
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
        colors = fieldColors(),
        enabled = enabled
    )
}

/** Each rule turns green as it is met. */
@Composable
private fun PasswordChecklist(rules: List<PasswordRule>) {
    Column(
        Modifier
            .fillMaxWidth()
            .background(SurfaceSoft, RoundedCornerShape(12.dp))
            .padding(horizontal = 12.dp, vertical = 10.dp)
    ) {
        rules.forEach { rule ->
            Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.padding(vertical = 2.dp)) {
                Icon(
                    if (rule.met) Icons.Default.CheckCircle else Icons.Default.RadioButtonUnchecked,
                    contentDescription = null,
                    tint = if (rule.met) Success else Muted.copy(alpha = .6f),
                    modifier = Modifier.size(16.dp)
                )
                Spacer(Modifier.width(8.dp))
                Text(
                    rule.label,
                    fontSize = 12.sp,
                    color = if (rule.met) Success else Muted,
                    fontWeight = if (rule.met) FontWeight.SemiBold else FontWeight.Normal
                )
            }
        }
    }
}

@Composable
private fun Messages(state: AuthUiState) {
    if (state.error != null) {
        Spacer(Modifier.height(6.dp))
        Text(state.error, color = MaterialTheme.colorScheme.error, fontSize = 12.sp, fontWeight = FontWeight.Medium)
    }
    if (state.notice != null) {
        Spacer(Modifier.height(6.dp))
        Text(state.notice, color = MidBlue, fontSize = 12.sp, fontWeight = FontWeight.Medium)
    }
}

@Composable
private fun StatusIcon(done: Boolean, emoji: String = "") {
    Box(
        Modifier
            .size(72.dp)
            .background(if (done) Success.copy(alpha = .12f) else Cyan.copy(alpha = .12f), CircleShape),
        contentAlignment = Alignment.Center
    ) {
        when {
            done -> Icon(Icons.Default.CheckCircle, contentDescription = "Done", tint = Success, modifier = Modifier.size(44.dp))
            emoji.isNotEmpty() -> Text(emoji, fontSize = 32.sp)
            else -> CircularProgressIndicator(color = Cyan, strokeWidth = 3.dp, modifier = Modifier.size(36.dp))
        }
    }
}

/** After sign up: waits for the emailed link to be clicked, then goes to Sign In by itself. */
@Composable
private fun VerifyWaitPage(state: AuthUiState, onResend: () -> Unit, onBack: () -> Unit) {
    Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
        StatusIcon(done = state.verifiedDone)
        Spacer(Modifier.height(16.dp))
        Text(
            if (state.verifiedDone) "Email verified" else "Verify your email",
            fontSize = 22.sp, fontWeight = FontWeight.Bold, color = Navy
        )
        Spacer(Modifier.height(6.dp))
        Text(
            if (state.verifiedDone) "Taking you to Sign In…" else "Check your inbox and click the verify link.",
            color = Muted, fontSize = 13.sp, textAlign = TextAlign.Center
        )
    }
    Spacer(Modifier.height(18.dp))
    val done = state.verifiedDone
    OutlinedTextField(
        value = state.pendingEmail,
        onValueChange = {},
        readOnly = true,
        modifier = Modifier.fillMaxWidth(),
        label = { Text("Email Address") },
        leadingIcon = { Icon(Icons.Default.Email, null, tint = if (done) Success else MaterialTheme.colorScheme.error) },
        isError = !done,
        supportingText = { Text(if (done) "Email verified" else "Email not verified", color = if (done) Success else MaterialTheme.colorScheme.error) },
        singleLine = true,
        shape = RoundedCornerShape(14.dp),
        colors = fieldColors()
    )
    Messages(state)
    if (!done) {
        Spacer(Modifier.height(10.dp))
        Text(
            "This page updates by itself once you click the link. Didn't get it? Check spam, or resend.",
            color = Muted, fontSize = 12.sp, textAlign = TextAlign.Center, modifier = Modifier.fillMaxWidth()
        )
        Spacer(Modifier.height(12.dp))
        OutlinedButton(
            onClick = onResend,
            enabled = !state.busy,
            modifier = Modifier.fillMaxWidth().height(48.dp),
            shape = RoundedCornerShape(14.dp),
            border = BorderStroke(1.dp, Color(0xFFCBD5E1))
        ) { Text("Resend link", color = MidBlue, fontWeight = FontWeight.SemiBold) }
        Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
            TextButton(onClick = onBack) {
                Text("Back to Sign In", color = MidBlue, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
            }
        }
    }
}

@Composable
private fun ForgotChoosePage(onEmail: () -> Unit, onBack: () -> Unit) {
    PageTitle("Forgot password?", "How would you like to reset your password?", onBack = onBack)
    ResetOption("📧", "Email", "Get a reset link in your inbox", enabled = true, onClick = onEmail)
    Spacer(Modifier.height(12.dp))
    ResetOption("📱", "Phone", "🔒 Coming soon", enabled = false, onClick = {})
}

@Composable
private fun ResetOption(emoji: String, title: String, subtitle: String, enabled: Boolean, onClick: () -> Unit) {
    OutlinedCard(
        onClick = onClick,
        enabled = enabled,
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(16.dp),
        border = BorderStroke(1.dp, if (enabled) Cyan.copy(alpha = .6f) else Color(0xFFE2E8F0)),
        colors = CardDefaults.outlinedCardColors(containerColor = White, disabledContainerColor = SurfaceSoft)
    ) {
        Row(Modifier.padding(16.dp).alpha(if (enabled) 1f else .55f), verticalAlignment = Alignment.CenterVertically) {
            Text(emoji, fontSize = 26.sp)
            Spacer(Modifier.width(14.dp))
            Column {
                Text(title, fontWeight = FontWeight.Bold, color = Navy, fontSize = 15.sp)
                Text(subtitle, color = Muted, fontSize = 12.sp)
            }
        }
    }
}

@Composable
private fun ForgotSentPage(state: AuthUiState, onResend: () -> Unit, onBack: () -> Unit) {
    Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
        StatusIcon(done = false, emoji = "📧")
        Spacer(Modifier.height(16.dp))
        Text("Check your email", fontSize = 22.sp, fontWeight = FontWeight.Bold, color = Navy)
        Spacer(Modifier.height(6.dp))
        Text(
            state.notice ?: "If an account exists for ${state.pendingEmail}, we've sent a password reset link to it.",
            color = Muted, fontSize = 13.sp, textAlign = TextAlign.Center
        )
        Spacer(Modifier.height(6.dp))
        Text(
            "Open the link on this phone to set a new password. It works for 1 hour.",
            color = Muted, fontSize = 12.sp, textAlign = TextAlign.Center
        )
        if (state.error != null) {
            Spacer(Modifier.height(6.dp))
            Text(state.error, color = MaterialTheme.colorScheme.error, fontSize = 12.sp)
        }
        Spacer(Modifier.height(16.dp))
        GradientButton(text = "Back to Sign In", loading = false, enabled = true, onClick = onBack, modifier = Modifier.fillMaxWidth())
        TextButton(onClick = onResend, enabled = !state.busy) {
            Text("Didn't get it? Send again", color = MidBlue, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
        }
    }
}

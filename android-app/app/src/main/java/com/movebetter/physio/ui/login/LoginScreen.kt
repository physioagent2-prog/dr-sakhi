package com.movebetter.physio.ui.login

import android.app.Activity
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.slideInVertically
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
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
import androidx.compose.material.icons.filled.Visibility
import androidx.compose.material.icons.filled.VisibilityOff
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.focus.onFocusChanged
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
    onPhoneReset: () -> Unit,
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
    // Fields the user has typed in or left. Messages only show for these.
    val touched = remember { mutableStateMapOf<String, Boolean>() }
    val isSignUpMode = state.screen == AuthScreen.SignUp

    // After the verify link is clicked the app returns here with the email filled in (shown green).
    LaunchedEffect(state.prefillEmail) {
        if (state.prefillEmail.isNotBlank()) email = state.prefillEmail
    }
    LaunchedEffect(state.screen) {
        password = ""
        confirm = ""
        touched.clear()
    }

    val context = LocalContext.current
    val scroll = rememberScrollState()
    val busy = state.busy
    fun touch(key: String) { touched[key] = true }
    fun shown(key: String, problem: String?) = if (touched[key] == true) problem else null

    // Problems per field (null = fine), from ErrorMessages via AuthValidation.
    val emailProblem = AuthValidation.email(email, signUp = isSignUpMode)
    val loginPwProblem = AuthValidation.loginPassword(password)
    val newPwProblem = AuthValidation.newPassword(password)
    val confirmProblem = AuthValidation.confirm(password, confirm)
    val nameProblem = AuthValidation.fullName(fullName)
    val phoneProblem = AuthValidation.phone(phone)
    val clinicProblem = AuthValidation.clinic(clinicName)
    val rulesMet = PasswordRules.allMet(password, confirm)
    val signUpValid = listOf(nameProblem, phoneProblem, clinicProblem, emailProblem, newPwProblem, confirmProblem)
        .all { it == null } && rulesMet && state.emailError == null
    val signInValid = emailProblem == null && loginPwProblem == null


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
                    Text("Dr. Sakhi", color = White, fontSize = 30.sp, fontWeight = FontWeight.Bold)
                    Text("Your physiotherapy companion", color = White, fontSize = 21.sp, fontWeight = FontWeight.SemiBold)
                    Spacer(Modifier.height(7.dp))
                    Text(
                        "Move better. Recover together.",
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
                                state = state,
                                onEmail = { onShowScreen(AuthScreen.ForgotEmail) },
                                onPhone = onPhoneReset,
                                onBack = { onShowScreen(AuthScreen.SignIn) }
                            )
                            AuthScreen.ForgotEmail -> {
                                PageTitle(
                                    "Reset with email",
                                    "Enter your account email. We'll send you a link to set a new password.",
                                    onBack = { onShowScreen(AuthScreen.ForgotChoose) }
                                )
                                Banner(state)
                                AuthField(
                                    value = email,
                                    onValueChange = { email = it; touch("email"); onEmailEdited() },
                                    label = "Email Address",
                                    icon = Icons.Default.Email,
                                    message = shown("email", emailProblem),
                                    valid = touched["email"] == true && emailProblem == null,
                                    onLeave = { touch("email") },
                                    keyboardType = KeyboardType.Email,
                                    enabled = !busy
                                )
                                Spacer(Modifier.height(16.dp))
                                GradientButton(
                                    text = "Send reset link",
                                    loading = busy,
                                    enabled = emailProblem == null,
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
                        Spacer(Modifier.height(14.dp))
                        Banner(state)
                        if (!isSignUpMode && state.unverified) {
                            TextButton(
                                onClick = { onResendVerification(email) },
                                enabled = !busy,
                                contentPadding = PaddingValues(horizontal = 4.dp, vertical = 0.dp)
                            ) {
                                Text("Resend verification link", color = MidBlue, fontSize = 13.sp, fontWeight = FontWeight.Bold)
                            }
                        }
                        Spacer(Modifier.height(6.dp))

                        if (isSignUpMode) {
                            AuthField(
                                value = fullName,
                                onValueChange = { fullName = it; touch("name"); onClear() },
                                label = "Full Name",
                                icon = Icons.Default.Person,
                                message = shown("name", nameProblem),
                                valid = touched["name"] == true && nameProblem == null,
                                onLeave = { touch("name") },
                                capitalization = KeyboardCapitalization.Words,
                                enabled = !busy
                            )
                            AuthField(
                                value = phone,
                                onValueChange = { phone = it; touch("phone"); onClear() },
                                label = "Phone Number",
                                icon = Icons.Default.Phone,
                                message = shown("phone", phoneProblem),
                                valid = touched["phone"] == true && phoneProblem == null,
                                onLeave = { touch("phone") },
                                keyboardType = KeyboardType.Phone,
                                enabled = !busy
                            )
                            AuthField(
                                value = clinicName,
                                onValueChange = { clinicName = it; touch("clinic"); onClear() },
                                label = "Clinic Name",
                                icon = Icons.Default.Business,
                                message = shown("clinic", clinicProblem),
                                valid = touched["clinic"] == true && clinicProblem == null,
                                onLeave = { touch("clinic") },
                                capitalization = KeyboardCapitalization.Words,
                                enabled = !busy
                            )
                        }

                        val verifiedEmail = state.emailVerified && email.trim().equals(state.prefillEmail, ignoreCase = true)
                        AuthField(
                            value = email,
                            onValueChange = { email = it; touch("email"); onEmailEdited() },
                            label = "Email Address",
                            icon = Icons.Default.Email,
                            message = state.emailError ?: (if (state.unverified) "Email not verified" else shown("email", emailProblem)),
                            valid = verifiedEmail || (touched["email"] == true && emailProblem == null && state.emailError == null && !state.unverified),
                            validText = if (verifiedEmail) ErrorMessages.Success.VERIFIED else null,
                            onLeave = { touch("email") },
                            keyboardType = KeyboardType.Email,
                            enabled = !busy
                        ) {
                            when (state.emailAction) {
                                EmailAction.Exists -> Row {
                                    InlineLink("Log in") { onShowScreen(AuthScreen.SignIn) }
                                    InlineLink("Forgot password?") { onShowScreen(AuthScreen.ForgotEmail) }
                                }
                                EmailAction.Unverified -> InlineLink("Resend verification link") { onResendVerification(email) }
                                EmailAction.None -> Unit
                            }
                        }

                        AuthField(
                            value = password,
                            onValueChange = { password = it; touch("password"); onClear() },
                            label = "Password",
                            icon = Icons.Default.Lock,
                            message = state.passwordError ?: shown("password", if (isSignUpMode) newPwProblem else loginPwProblem),
                            valid = isSignUpMode && touched["password"] == true && newPwProblem == null && rulesMetIgnoringMatch(password),
                            onLeave = { touch("password") },
                            keyboardType = KeyboardType.Password,
                            secret = true,
                            visible = passwordVisible,
                            onToggleVisible = { passwordVisible = !passwordVisible },
                            enabled = !busy
                        )

                        if (isSignUpMode) {
                            PasswordChecklist(PasswordRules.check(password, confirm))
                            Spacer(Modifier.height(10.dp))
                            AuthField(
                                value = confirm,
                                onValueChange = { confirm = it; touch("confirm"); onClear() },
                                label = "Confirm Password",
                                icon = Icons.Default.Lock,
                                message = shown("confirm", confirmProblem),
                                valid = touched["confirm"] == true && confirmProblem == null,
                                onLeave = { touch("confirm") },
                                keyboardType = KeyboardType.Password,
                                secret = true,
                                visible = passwordVisible,
                                onToggleVisible = { passwordVisible = !passwordVisible },
                                enabled = !busy
                            )
                        } else {
                            Row(
                                Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.End
                            ) {
                                TextButton(
                                    onClick = { onShowScreen(AuthScreen.ForgotChoose) },
                                    enabled = !busy,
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

                        Spacer(Modifier.height(12.dp))
                        GradientButton(
                            text = if (isSignUpMode) "Create Account" else "Sign In",
                            loading = busy,
                            enabled = if (isSignUpMode) signUpValid else signInValid,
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
                                        onGoogleSignInError(ErrorMessages.GENERIC)
                                    }
                                },
                                enabled = !busy,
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
                                enabled = !busy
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
private val ErrorRed = Color(0xFFDC2626)

private fun rulesMetIgnoringMatch(password: String) =
    PasswordRules.check(password, password).all { it.met } && password.none { it.isWhitespace() }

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
    Spacer(Modifier.height(14.dp))
}

/** Top banner: red for server and network errors, blue for information. */
@Composable
private fun Banner(state: AuthUiState) {
    val text: String = state.error ?: state.notice ?: return
    val isError = state.error != null
    val bg = if (isError) Color(0xFFFEF2F2) else Color(0xFFEFF6FF)
    val fg = if (isError) ErrorRed else Color(0xFF1D4ED8)
    Row(
        Modifier
            .fillMaxWidth()
            .background(bg, RoundedCornerShape(12.dp))
            .border(1.dp, fg.copy(alpha = .25f), RoundedCornerShape(12.dp))
            .padding(horizontal = 12.dp, vertical = 10.dp),
        verticalAlignment = Alignment.Top
    ) {
        Text(if (isError) "⚠" else "ℹ", color = fg, fontSize = 13.sp)
        Spacer(Modifier.width(8.dp))
        Text(text, color = fg, fontSize = 13.sp, fontWeight = FontWeight.Medium)
    }
    Spacer(Modifier.height(10.dp))
}

@Composable
private fun InlineLink(text: String, onClick: () -> Unit) {
    TextButton(onClick = onClick, contentPadding = PaddingValues(horizontal = 4.dp, vertical = 0.dp), modifier = Modifier.height(30.dp)) {
        Text(text, color = MidBlue, fontSize = 12.sp, fontWeight = FontWeight.Bold)
    }
}

/**
 * A text field with its message underneath: red with the problem, or green once valid.
 * [onLeave] runs when the field loses focus, so leaving a field counts as touching it.
 */
@Composable
private fun AuthField(
    value: String,
    onValueChange: (String) -> Unit,
    label: String,
    icon: androidx.compose.ui.graphics.vector.ImageVector,
    message: String?,
    valid: Boolean,
    onLeave: () -> Unit,
    validText: String? = null,
    keyboardType: KeyboardType = KeyboardType.Text,
    capitalization: KeyboardCapitalization = KeyboardCapitalization.None,
    secret: Boolean = false,
    visible: Boolean = false,
    onToggleVisible: () -> Unit = {},
    enabled: Boolean = true,
    extra: (@Composable () -> Unit)? = null
) {
    var hadFocus by remember { mutableStateOf(false) }
    val green = valid && message == null
    val colors = if (green) OutlinedTextFieldDefaults.colors(
        focusedBorderColor = Success, unfocusedBorderColor = Success, focusedLabelColor = Success,
        unfocusedLabelColor = Success, cursorColor = Success,
        focusedContainerColor = White, unfocusedContainerColor = White
    ) else fieldColors()
    OutlinedTextField(
        value = value,
        onValueChange = onValueChange,
        modifier = Modifier
            .fillMaxWidth()
            .onFocusChanged {
                if (hadFocus && !it.isFocused) onLeave()
                hadFocus = it.isFocused
            },
        label = { Text(label) },
        leadingIcon = { Icon(icon, null, tint = if (green) Success else MidBlue) },
        trailingIcon = when {
            secret -> {
                {
                    IconButton(onClick = onToggleVisible) {
                        Icon(
                            if (visible) Icons.Default.VisibilityOff else Icons.Default.Visibility,
                            contentDescription = if (visible) "Hide password" else "Show password",
                            tint = Muted
                        )
                    }
                }
            }
            green -> { { Icon(Icons.Default.CheckCircle, contentDescription = "Looks good", tint = Success) } }
            else -> null
        },
        isError = message != null,
        supportingText = when {
            message != null -> { { Text(message) } }
            green && validText != null -> { { Text(validText, color = Success) } }
            else -> null
        },
        visualTransformation = if (secret && !visible) PasswordVisualTransformation() else VisualTransformation.None,
        singleLine = true,
        shape = RoundedCornerShape(14.dp),
        keyboardOptions = KeyboardOptions(keyboardType = keyboardType, capitalization = capitalization),
        colors = colors,
        enabled = enabled
    )
    if (extra != null) extra()
    Spacer(Modifier.height(8.dp))
}

/** Each rule turns from ✗ (red) to ✓ (green) as it is met. */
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
                Text(
                    if (rule.met) "✓" else "✗",
                    color = if (rule.met) Success else ErrorRed,
                    fontSize = 13.sp,
                    fontWeight = FontWeight.Bold,
                    modifier = Modifier.width(18.dp)
                )
                Text(
                    rule.label,
                    fontSize = 12.sp,
                    color = if (rule.met) Success else ErrorRed,
                    fontWeight = if (rule.met) FontWeight.SemiBold else FontWeight.Normal
                )
            }
        }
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
    val done = state.verifiedDone
    Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
        StatusIcon(done = done)
        Spacer(Modifier.height(16.dp))
        Text(
            if (done) ErrorMessages.Success.VERIFIED else ErrorMessages.Success.WAITING,
            fontSize = 20.sp, fontWeight = FontWeight.Bold, color = Navy, textAlign = TextAlign.Center
        )
        Spacer(Modifier.height(6.dp))
        Text(
            if (done) "Taking you to Sign In…" else "Check your inbox and click the verify link. This page updates by itself.",
            color = Muted, fontSize = 13.sp, textAlign = TextAlign.Center
        )
    }
    Spacer(Modifier.height(16.dp))
    Banner(state)
    OutlinedTextField(
        value = state.pendingEmail,
        onValueChange = {},
        readOnly = true,
        modifier = Modifier.fillMaxWidth(),
        label = { Text("Email Address") },
        leadingIcon = { Icon(Icons.Default.Email, null, tint = if (done) Success else ErrorRed) },
        isError = !done,
        supportingText = {
            Text(if (done) ErrorMessages.Success.VERIFIED else "Email not verified", color = if (done) Success else ErrorRed)
        },
        singleLine = true,
        shape = RoundedCornerShape(14.dp),
        colors = fieldColors()
    )
    if (!done) {
        Spacer(Modifier.height(10.dp))
        Text(
            "Didn't get it? Check spam, or send a new link.",
            color = Muted, fontSize = 12.sp, textAlign = TextAlign.Center, modifier = Modifier.fillMaxWidth()
        )
        Spacer(Modifier.height(12.dp))
        OutlinedButton(
            onClick = onResend,
            enabled = !state.busy,
            modifier = Modifier.fillMaxWidth().height(48.dp),
            shape = RoundedCornerShape(14.dp),
            border = BorderStroke(1.dp, Color(0xFFCBD5E1))
        ) { Text("Resend verification link", color = MidBlue, fontWeight = FontWeight.SemiBold) }
        Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
            TextButton(onClick = onBack) {
                Text("Back to Sign In", color = MidBlue, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
            }
        }
    }
}

@Composable
private fun ForgotChoosePage(state: AuthUiState, onEmail: () -> Unit, onPhone: () -> Unit, onBack: () -> Unit) {
    PageTitle("Forgot password?", "How would you like to reset your password?", onBack = onBack)
    Banner(state)
    ResetOption("📧", "Email", "Get a reset link in your inbox", available = true, onClick = onEmail)
    Spacer(Modifier.height(12.dp))
    ResetOption("📱", "Phone", "🔒 Coming soon", available = false, onClick = onPhone)
}

@Composable
private fun ResetOption(emoji: String, title: String, subtitle: String, available: Boolean, onClick: () -> Unit) {
    // The phone option stays tappable so it can explain that it is coming soon.
    OutlinedCard(
        onClick = onClick,
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(16.dp),
        border = BorderStroke(1.dp, if (available) Cyan.copy(alpha = .6f) else Color(0xFFE2E8F0)),
        colors = CardDefaults.outlinedCardColors(containerColor = if (available) White else SurfaceSoft)
    ) {
        Row(Modifier.padding(16.dp).alpha(if (available) 1f else .55f), verticalAlignment = Alignment.CenterVertically) {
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
        Text(ErrorMessages.Success.FORGOT_SENT, color = Muted, fontSize = 13.sp, textAlign = TextAlign.Center)
        Spacer(Modifier.height(6.dp))
        Text(
            "Open the link on this phone to set a new password. It works for 1 hour.",
            color = Muted, fontSize = 12.sp, textAlign = TextAlign.Center
        )
        if (state.error != null) {
            Spacer(Modifier.height(10.dp))
            Banner(state.copy(notice = null))
        }
        Spacer(Modifier.height(16.dp))
        GradientButton(text = "Back to Sign In", loading = false, enabled = true, onClick = onBack, modifier = Modifier.fillMaxWidth())
        TextButton(onClick = onResend, enabled = !state.busy) {
            Text("Didn't get it? Send again", color = MidBlue, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
        }
    }
}

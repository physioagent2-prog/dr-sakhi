package com.movebetter.physio

import android.content.Intent
import android.os.Bundle
import android.widget.Toast
import androidx.activity.viewModels
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Surface
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.core.view.WindowCompat
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.rememberNavController
import com.movebetter.physio.data.repository.AuthGateway
import com.movebetter.physio.di.ServiceLocator
import com.movebetter.physio.ui.home.HomeScreen
import com.movebetter.physio.ui.login.AuthViewModel
import com.movebetter.physio.ui.login.LoginScreen
import com.movebetter.physio.ui.theme.MoveBetterTheme
import com.movebetter.physio.ui.theme.Navy
import com.movebetter.physio.ui.theme.SurfaceSoft

class MainActivity : ComponentActivity() {
    private val authViewModel: AuthViewModel by viewModels {
        AuthVmFactory(ServiceLocator.repository(applicationContext))
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handleAuthRedirect(intent)
    }

    /** Google sign-in finishes in the browser, which sends the user back here as movebetter://auth. */
    private fun handleAuthRedirect(intent: Intent?) {
        val uri = intent?.data ?: return
        if (uri.scheme != "movebetter" || uri.host != "auth") return
        authViewModel.finishGoogleSignIn(
            uri.getQueryParameter("token"), uri.getQueryParameter("error"), uri.getQueryParameter("refresh_token")
        )
        intent.data = null
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        WindowCompat.getInsetsController(window, window.decorView).isAppearanceLightStatusBars = true
        WindowCompat.getInsetsController(window, window.decorView).isAppearanceLightNavigationBars = true

        handleAuthRedirect(intent)
        setContent {
            MoveBetterTheme {
                val vm = authViewModel
                val state by vm.state.collectAsState()
                val nav = rememberNavController()
                val context = LocalContext.current

                // Success messages (account created, link sent, welcome back) show as a toast.
                LaunchedEffect(state.toast) {
                    state.toast?.let {
                        Toast.makeText(context, it, Toast.LENGTH_LONG).show()
                        vm.toastShown()
                    }
                }

                LaunchedEffect(state.loading, state.authenticated) {
                    if (!state.loading) {
                        val destination = if (state.authenticated) "home" else "login"
                        nav.navigate(destination) {
                            popUpTo(nav.graph.id) { inclusive = true }
                            launchSingleTop = true
                        }
                    }
                }

                Surface(Modifier.fillMaxSize(), color = SurfaceSoft) {
                    if (state.loading) {
                        Box(
                            Modifier
                                .fillMaxSize()
                                .background(SurfaceSoft),
                            contentAlignment = Alignment.Center
                        ) {
                            CircularProgressIndicator(color = Navy, strokeWidth = 3.dp)
                        }
                    } else {
                        NavHost(
                            navController = nav,
                            startDestination = if (state.authenticated) "home" else "login",
                            modifier = Modifier.fillMaxSize()
                        ) {
                            composable("login") {
                                LoginScreen(
                                    state = state,
                                    onSignIn = { email, password -> vm.signInWithEmail(email, password) },
                                    onSignUp = { name, phone, clinic, email, pass, confirm ->
                                        vm.signUpWithEmail(name, phone, clinic, email, pass, confirm)
                                    },
                                    onGoogleSignInClick = { activity -> vm.signInWithGoogle(activity) },
                                    onGoogleSignInError = { err -> vm.setError(err) },
                                    onResendVerification = { email -> vm.resendVerification(email) },
                                    onForgotPassword = { email -> vm.sendPasswordReset(email) },
                                    onPhoneReset = vm::phoneResetTapped,
                                    onShowScreen = vm::showScreen,
                                    onEmailEdited = vm::emailEdited,
                                    onClear = { vm.clearMessages() }
                                )
                            }
                            composable("home") {
                                HomeScreen(
                                    fullName = state.fullName,
                                    phoneNumber = state.email,
                                    onLogout = vm::logout
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}

private class AuthVmFactory(private val repository: AuthGateway) : ViewModelProvider.Factory {
    @Suppress("UNCHECKED_CAST")
    override fun <T : ViewModel> create(modelClass: Class<T>): T =
        AuthViewModel(repository) as T
}
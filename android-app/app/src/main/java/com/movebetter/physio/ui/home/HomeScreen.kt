package com.movebetter.physio.ui.home

import android.annotation.SuppressLint
import android.net.Uri
import android.webkit.JavascriptInterface
import android.webkit.PermissionRequest
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import com.google.firebase.auth.FirebaseAuth
import com.movebetter.physio.AndroidAuthBridge
import com.movebetter.physio.data.repository.ClinicProfile
import com.movebetter.physio.data.repository.ClinicRepository
import com.movebetter.physio.ui.theme.MidBlue
import com.movebetter.physio.ui.theme.Muted
import com.movebetter.physio.ui.theme.Navy
import com.movebetter.physio.ui.theme.SurfaceSoft
import com.movebetter.physio.ui.theme.White
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONObject

private const val DEFAULT_CLINIC_URL = "http://127.0.0.1:8000"

private fun normalizeAccountKey(raw: String): String {
    val clean = raw.trim().lowercase()
    if (clean.isBlank() || clean == "firebase-user" || clean == "null" || clean == "undefined") return ""
    return clean.replace(Regex("[^a-z0-9@._-]"), "_")
}

private class AndroidBridge(
    private val onLogoutCallback: () -> Unit,
    private val onOpenClinicSetupCallback: (String) -> Unit,
    private val onWebUserSyncedCallback: (String) -> Unit
) {
    @JavascriptInterface
    fun logout() {
        onLogoutCallback()
    }

    @JavascriptInterface
    fun openClinicSetup() {
        onOpenClinicSetupCallback("")
    }

    @JavascriptInterface
    fun openClinicSetupForUser(uidFromWeb: String) {
        onOpenClinicSetupCallback(uidFromWeb.trim())
    }

    @JavascriptInterface
    fun syncWebUser(uid: String) {
        onWebUserSyncedCallback(uid.trim())
    }
}

private fun syncClinicProfileWithWebView(webView: WebView?, profile: ClinicProfile?) {
    if (webView == null) return
    if (profile == null) {
        val clearScript = """
            (function() {
                localStorage.removeItem('mb_clinic_profile');
                window.dispatchEvent(new CustomEvent('clinicProfileUpdated', { detail: null }));
            })();
        """.trimIndent()
        webView.evaluateJavascript(clearScript, null)
    } else {
        val clinicJson = profile.toJsonString()
        val script = """
            (function() {
                localStorage.setItem('mb_clinic_profile', ${JSONObject.quote(clinicJson)});
                window.dispatchEvent(new CustomEvent('clinicProfileUpdated', { detail: $clinicJson }));
            })();
        """.trimIndent()
        webView.evaluateJavascript(script, null)
    }
}

@SuppressLint("SetJavaScriptEnabled")
@Composable
fun HomeScreen(
    fullName: String,
    phoneNumber: String,
    onLogout: () -> Unit
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val prefs = remember { context.getSharedPreferences("clinic_server_prefs", android.content.Context.MODE_PRIVATE) }

    val savedUrl = remember {
        val stored = prefs.getString("server_url", null)
        if (stored.isNullOrBlank() || stored == "http://10.0.2.2:8000") DEFAULT_CLINIC_URL else stored
    }

    var serverUrl by remember { mutableStateOf(savedUrl) }
    var urlInput by remember { mutableStateOf(savedUrl) }
    var webViewRef by remember { mutableStateOf<WebView?>(null) }
    var isLoading by remember { mutableStateOf(true) }
    var loadError by remember { mutableStateOf<String?>(null) }
    var filePathCallback by remember { mutableStateOf<ValueCallback<Array<Uri>>?>(null) }

    var nativeUid by remember { mutableStateOf(FirebaseAuth.getInstance().currentUser?.uid.orEmpty()) }
    var webSyncedUid by remember { mutableStateOf("") }
    var lastCheckedUid by remember { mutableStateOf("") }

    DisposableEffect(Unit) {
        val auth = FirebaseAuth.getInstance()
        val listener = FirebaseAuth.AuthStateListener { firebaseAuth ->
            nativeUid = firebaseAuth.currentUser?.uid.orEmpty()
        }
        auth.addAuthStateListener(listener)
        onDispose { auth.removeAuthStateListener(listener) }
    }

    val currentUser = FirebaseAuth.getInstance().currentUser
    val userEmail = currentUser?.email?.takeIf { it.isNotBlank() } ?: phoneNumber
    val displayName = fullName.trim().ifBlank { userEmail.substringBefore("@").ifBlank { "Doctor" } }

    // WebView active account always overrides native fallback
    val activeUid = remember(webSyncedUid, nativeUid, userEmail) {
        normalizeAccountKey(webSyncedUid)
            .ifBlank { normalizeAccountKey(nativeUid) }
            .ifBlank { normalizeAccountKey(userEmail) }
    }
    val latestActiveUid by rememberUpdatedState(activeUid)

    var showClinicSetupDialog by remember { mutableStateOf(false) }
    var dialogAccountUid by remember { mutableStateOf("") }
    var isFirstTimeSetup by remember { mutableStateOf(false) }
    var clinicProfile by remember { mutableStateOf<ClinicProfile?>(null) }

    val fileChooserLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.GetMultipleContents()
    ) { uris ->
        filePathCallback?.onReceiveValue(uris.toTypedArray())
        filePathCallback = null
    }

    val micPermissionLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.RequestPermission()
    ) { }

    // Single Firestore call per account to check first-time setup & load saved profile
    LaunchedEffect(activeUid) {
        if (activeUid.isNotBlank() && activeUid != lastCheckedUid) {
            lastCheckedUid = activeUid
            clinicProfile = null
            showClinicSetupDialog = false
            isFirstTimeSetup = false
            syncClinicProfileWithWebView(webViewRef, null)

            val loadedProfile = ClinicRepository.getClinicProfile(activeUid)
            clinicProfile = loadedProfile
            syncClinicProfileWithWebView(webViewRef, loadedProfile)
            if (loadedProfile == null) {
                dialogAccountUid = activeUid
                isFirstTimeSetup = true
                showClinicSetupDialog = true
            }
        }
    }

    LaunchedEffect(serverUrl, isLoading, loadError) {
        if (isLoading && loadError == null) {
            delay(8000)
            if (isLoading && loadError == null) {
                webViewRef?.stopLoading()
                isLoading = false
                loadError = "Connection timed out (8s). Ensure FastAPI server is running on port 8000 and USB reverse / Wi-Fi IP is active."
            }
        }
    }

    BackHandler(enabled = webViewRef?.canGoBack() == true) {
        webViewRef?.goBack()
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(SurfaceSoft)
            .windowInsetsPadding(WindowInsets.safeDrawing)
    ) {
        if (loadError == null) {
            AndroidView(
                modifier = Modifier.fillMaxSize(),
                factory = { ctx ->
                    WebView(ctx).apply {
                        settings.apply {
                            javaScriptEnabled = true
                            domStorageEnabled = true
                            databaseEnabled = true
                            allowFileAccess = true
                            allowContentAccess = true
                            mediaPlaybackRequiresUserGesture = false
                            mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
                            useWideViewPort = true
                            loadWithOverviewMode = true
                            cacheMode = WebSettings.LOAD_DEFAULT
                        }

                        addJavascriptInterface(
                            AndroidAuthBridge(ctx as ComponentActivity, this),
                            "AndroidAuth"
                        )

                        addJavascriptInterface(
                            AndroidBridge(
                                onLogoutCallback = {
                                    post {
                                        FirebaseAuth.getInstance().signOut()
                                        nativeUid = ""
                                        webSyncedUid = ""
                                        lastCheckedUid = ""
                                        clinicProfile = null
                                        showClinicSetupDialog = false
                                        syncClinicProfileWithWebView(webViewRef, null)
                                        onLogout()
                                    }
                                },
                                onOpenClinicSetupCallback = { uidFromWeb ->
                                    post {
                                        val targetUid = normalizeAccountKey(uidFromWeb)
                                            .ifBlank { latestActiveUid }
                                        if (targetUid.isBlank()) return@post

                                        lastCheckedUid = targetUid
                                        webSyncedUid = targetUid
                                        dialogAccountUid = targetUid
                                        isFirstTimeSetup = false
                                        showClinicSetupDialog = true

                                        scope.launch {
                                            val loaded = ClinicRepository.getClinicProfile(targetUid)
                                            clinicProfile = loaded
                                        }
                                    }
                                },
                                onWebUserSyncedCallback = { uidFromWeb ->
                                    post {
                                        val normalized = normalizeAccountKey(uidFromWeb)
                                        if (normalized.isBlank()) {
                                            if (webSyncedUid.isNotBlank() || nativeUid.isNotBlank()) {
                                                FirebaseAuth.getInstance().signOut()
                                                nativeUid = ""
                                                webSyncedUid = ""
                                                lastCheckedUid = ""
                                                clinicProfile = null
                                                showClinicSetupDialog = false
                                                syncClinicProfileWithWebView(webViewRef, null)
                                            }
                                        } else if (normalized != normalizeAccountKey(webSyncedUid)) {
                                            webSyncedUid = normalized
                                        }
                                    }
                                }
                            ),
                            "AndroidBridge"
                        )

                        webChromeClient = object : WebChromeClient() {
                            override fun onPermissionRequest(request: PermissionRequest?) {
                                micPermissionLauncher.launch(android.Manifest.permission.RECORD_AUDIO)
                                request?.grant(request.resources)
                            }

                            override fun onShowFileChooser(
                                webView: WebView?,
                                callback: ValueCallback<Array<Uri>>?,
                                fileChooserParams: FileChooserParams?
                            ): Boolean {
                                filePathCallback?.onReceiveValue(null)
                                filePathCallback = callback
                                fileChooserLauncher.launch("*/*")
                                return true
                            }
                        }

                        webViewClient = object : WebViewClient() {
                            override fun shouldOverrideUrlLoading(
                                view: WebView?,
                                request: WebResourceRequest?
                            ): Boolean = false

                            override fun onReceivedError(
                                view: WebView?,
                                request: WebResourceRequest?,
                                error: WebResourceError?
                            ) {
                                if (request?.isForMainFrame == true) {
                                    isLoading = false
                                    loadError = error?.description?.toString() ?: "Unable to connect to clinic server"
                                }
                            }

                            override fun onPageFinished(view: WebView?, url: String?) {
                                super.onPageFinished(view, url)
                                if (loadError != null) return

                                val currentNativeUid = FirebaseAuth.getInstance().currentUser?.uid.orEmpty()
                                val userSyncSnippet = if (currentNativeUid.isNotBlank()) {
                                    val resolvedEmail = if (userEmail.contains("@")) userEmail else "$currentNativeUid@movebetter.local"
                                    val userJson = JSONObject().apply {
                                        put("id", currentNativeUid)
                                        put("uid", currentNativeUid)
                                        put("phone", phoneNumber)
                                        put("full_name", displayName)
                                        put("email", resolvedEmail)
                                        put("role", "Admin")
                                    }.toString()
                                    val token = "firebase:$currentNativeUid:$resolvedEmail"
                                    """
                                        if (!localStorage.getItem('mb_user')) {
                                            localStorage.setItem('mb_token', ${JSONObject.quote(token)});
                                            localStorage.setItem('mb_user', ${JSONObject.quote(userJson)});
                                            if (typeof checkSession === 'function') { checkSession(); }
                                            var nameEl = document.getElementById('current-user-name');
                                            if (nameEl) nameEl.textContent = ${JSONObject.quote(displayName)};
                                        }
                                    """.trimIndent()
                                } else {
                                    ""
                                }

                                val injectScript = """
                                    (function() {
                                        $userSyncSnippet

                                        function getActiveWebUid() {
                                            try {
                                                if (window.firebase && firebase.auth && firebase.auth().currentUser) {
                                                    var u = firebase.auth().currentUser;
                                                    return String(u.uid || u.email || '');
                                                }
                                            } catch (e) {}
                                            try {
                                                var raw = localStorage.getItem('mb_user');
                                                if (raw) {
                                                    var parsed = JSON.parse(raw);
                                                    var id = parsed.uid || parsed.email || parsed.id || '';
                                                    if (id && id !== 'firebase-user') return String(id);
                                                }
                                            } catch (e) {}
                                            try {
                                                var tok = localStorage.getItem('mb_token') || '';
                                                if (tok.indexOf('firebase:') === 0) {
                                                    var parts = tok.split(':');
                                                    if (parts[1] && parts[1] !== 'firebase-user') return String(parts[1]);
                                                }
                                            } catch (e) {}
                                            return '';
                                        }

                                        function syncUidToAndroid() {
                                            var uid = getActiveWebUid();
                                            if (window.AndroidBridge && typeof window.AndroidBridge.syncWebUser === 'function') {
                                                window.AndroidBridge.syncWebUser(uid);
                                            }
                                        }

                                        try {
                                            if (window.firebase && firebase.auth) {
                                                firebase.auth().onAuthStateChanged(function(user) {
                                                    var uid = user ? String(user.uid || user.email || '') : getActiveWebUid();
                                                    if (window.AndroidBridge && typeof window.AndroidBridge.syncWebUser === 'function') {
                                                        window.AndroidBridge.syncWebUser(uid);
                                                    }
                                                });
                                            }
                                        } catch (e) {}

                                        syncUidToAndroid();
                                        setInterval(syncUidToAndroid, 1000);

                                        function injectClinicSetupIntoSheet() {
                                            var sheet = document.getElementById('a-sheet');
                                            if (!sheet || sheet.querySelector('[data-clinic-setup="1"]')) return;
                                            var logoutBtn = sheet.querySelector('[data-logout="1"]');
                                            if (!logoutBtn) return;

                                            var btn = document.createElement('button');
                                            btn.type = 'button';
                                            btn.className = 'it';
                                            btn.setAttribute('data-clinic-setup', '1');
                                            btn.innerHTML = '<i>🏥</i>Clinic Setup';
                                            btn.addEventListener('click', function(e) {
                                                e.preventDefault();
                                                e.stopPropagation();
                                                sheet.classList.remove('on');
                                                var bg = document.getElementById('a-bg');
                                                if (bg) bg.classList.remove('on');
                                                var currentWebUid = getActiveWebUid();
                                                if (window.AndroidBridge && typeof window.AndroidBridge.openClinicSetupForUser === 'function') {
                                                    window.AndroidBridge.openClinicSetupForUser(currentWebUid);
                                                } else if (window.AndroidBridge && typeof window.AndroidBridge.openClinicSetup === 'function') {
                                                    window.AndroidBridge.openClinicSetup();
                                                }
                                            });
                                            logoutBtn.parentNode.insertBefore(btn, logoutBtn);
                                        }

                                        injectClinicSetupIntoSheet();
                                        if (!window.__mbSheetObserver) {
                                            window.__mbSheetObserver = new MutationObserver(injectClinicSetupIntoSheet);
                                            window.__mbSheetObserver.observe(document.body, { childList: true, subtree: true });
                                        }
                                    })();
                                """.trimIndent()

                                view?.evaluateJavascript(injectScript, null)
                                syncClinicProfileWithWebView(view, clinicProfile)
                                isLoading = false
                            }
                        }

                        webViewRef = this
                        loadUrl(serverUrl)
                    }
                }
            )
        } else {
            Column(
                modifier = Modifier
                    .fillMaxSize()
                    .padding(24.dp),
                verticalArrangement = Arrangement.Center,
                horizontalAlignment = Alignment.CenterHorizontally
            ) {
                Text(
                    "Connect to Clinic Server",
                    fontSize = 22.sp,
                    fontWeight = FontWeight.Bold,
                    color = Navy
                )
                Spacer(Modifier.height(8.dp))
                Text(
                    "Logged in as $displayName ($userEmail).",
                    fontSize = 13.sp,
                    color = Muted,
                    textAlign = TextAlign.Center
                )
                Spacer(Modifier.height(8.dp))
                Text(
                    loadError ?: "",
                    fontSize = 12.sp,
                    color = MaterialTheme.colorScheme.error,
                    textAlign = TextAlign.Center
                )
                Spacer(Modifier.height(16.dp))
                OutlinedTextField(
                    value = urlInput,
                    onValueChange = { urlInput = it },
                    label = { Text("Server URL (USB: http://127.0.0.1:8000)") },
                    singleLine = true,
                    shape = RoundedCornerShape(12.dp),
                    modifier = Modifier.fillMaxWidth()
                )
                Spacer(Modifier.height(16.dp))
                Button(
                    onClick = {
                        val cleaned = urlInput.trim().trimEnd('/')
                        if (cleaned.isNotBlank()) {
                            prefs.edit().putString("server_url", cleaned).apply()
                            serverUrl = cleaned
                            loadError = null
                            isLoading = true
                        }
                    },
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(48.dp),
                    shape = RoundedCornerShape(12.dp),
                    colors = ButtonDefaults.buttonColors(containerColor = MidBlue)
                ) {
                    Text("Connect & Open Clinic", color = White, fontWeight = FontWeight.Bold)
                }
                Spacer(Modifier.height(10.dp))
                OutlinedButton(
                    onClick = {
                        val target = activeUid
                        if (target.isNotBlank()) {
                            dialogAccountUid = target
                            isFirstTimeSetup = false
                            showClinicSetupDialog = true
                            scope.launch {
                                clinicProfile = ClinicRepository.getClinicProfile(target)
                            }
                        }
                    },
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(46.dp),
                    shape = RoundedCornerShape(12.dp)
                ) {
                    Text("Clinic Setup & Inventory", color = MidBlue, fontWeight = FontWeight.SemiBold)
                }
                Spacer(Modifier.height(10.dp))
                OutlinedButton(
                    onClick = {
                        FirebaseAuth.getInstance().signOut()
                        nativeUid = ""
                        webSyncedUid = ""
                        lastCheckedUid = ""
                        clinicProfile = null
                        showClinicSetupDialog = false
                        syncClinicProfileWithWebView(webViewRef, null)
                        onLogout()
                    },
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(46.dp),
                    shape = RoundedCornerShape(12.dp)
                ) {
                    Text("Logout", color = Navy)
                }
            }
        }

        if (isLoading && loadError == null) {
            Column(
                modifier = Modifier.align(Alignment.Center),
                horizontalAlignment = Alignment.CenterHorizontally
            ) {
                CircularProgressIndicator(color = Navy)
                Spacer(Modifier.height(12.dp))
                Text("Connecting to $serverUrl...", color = Muted, fontSize = 13.sp)
            }
        }

        if (showClinicSetupDialog && dialogAccountUid.isNotBlank()) {
            ClinicSetupDialog(
                uid = dialogAccountUid,
                initialProfile = clinicProfile,
                isFirstTime = isFirstTimeSetup,
                onSaved = { savedProfile ->
                    clinicProfile = savedProfile
                    isFirstTimeSetup = false
                    showClinicSetupDialog = false
                    syncClinicProfileWithWebView(webViewRef, savedProfile)
                },
                onDismiss = {
                    showClinicSetupDialog = false
                }
            )
        }
    }
}
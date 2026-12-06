package com.movebetter.physio.ui.home

import android.annotation.SuppressLint
import android.content.pm.PackageManager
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
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.core.content.ContextCompat
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import com.movebetter.physio.AndroidAuthBridge
import com.movebetter.physio.data.network.ApiConfig
import com.movebetter.physio.di.ServiceLocator
import com.movebetter.physio.ui.theme.MidBlue
import com.movebetter.physio.ui.theme.Muted
import com.movebetter.physio.ui.theme.Navy
import com.movebetter.physio.ui.theme.SurfaceSoft
import com.movebetter.physio.ui.theme.White
import kotlinx.coroutines.delay

// The app screens on the Dr. Sakhi v1 backend (set at build time, defaults to the AWS test server)
private val DEFAULT_CLINIC_URL = ApiConfig.CLINIC_APP_URL
private val OLD_LOCAL_URLS = setOf("http://10.0.2.2:8000", "http://127.0.0.1:8000")

private fun normalizeAccountKey(raw: String): String {
    val clean = raw.trim().lowercase()
    if (clean.isBlank() || clean == "firebase-user" || clean == "null" || clean == "undefined") return ""
    return clean.replace(Regex("[^a-z0-9@._-]"), "_")
}

// The clinic profile and first-time onboarding live in the web screens (frontend/js/clinic-profile.js).
private class AndroidBridge(
    private val appContext: android.content.Context,
    private val onLogoutCallback: () -> Unit,
    private val onWebUserSyncedCallback: (String) -> Unit
) {
    /** Treatment plan PDFs: the WebView can't download blobs, so the page hands the file over as base64.
     *  Saved to Downloads (Android 10+) or the app's Documents folder, then opened in the PDF viewer. */
    @JavascriptInterface
    fun savePdf(base64: String, fileName: String): String {
        return try {
            val bytes = android.util.Base64.decode(base64, android.util.Base64.DEFAULT)
            val safe = fileName.replace(Regex("[^A-Za-z0-9 ._-]"), "_").ifBlank { "treatment-plan.pdf" }
            val uri: Uri
            if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.Q) {
                val values = android.content.ContentValues().apply {
                    put(android.provider.MediaStore.Downloads.DISPLAY_NAME, safe)
                    put(android.provider.MediaStore.Downloads.MIME_TYPE, "application/pdf")
                }
                uri = appContext.contentResolver.insert(
                    android.provider.MediaStore.Downloads.EXTERNAL_CONTENT_URI, values
                ) ?: return "error"
                appContext.contentResolver.openOutputStream(uri)?.use { it.write(bytes) }
            } else {
                val dir = appContext.getExternalFilesDir(android.os.Environment.DIRECTORY_DOCUMENTS) ?: return "error"
                val file = java.io.File(dir, safe)
                file.writeBytes(bytes)
                return "saved:" + file.absolutePath
            }
            val view = android.content.Intent(android.content.Intent.ACTION_VIEW).apply {
                setDataAndType(uri, "application/pdf")
                addFlags(android.content.Intent.FLAG_GRANT_READ_URI_PERMISSION or android.content.Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            try { appContext.startActivity(view) } catch (_: Exception) { }
            "saved:Downloads/$safe"
        } catch (e: Exception) {
            "error"
        }
    }

    @JavascriptInterface
    fun logout() {
        onLogoutCallback()
    }

    @JavascriptInterface
    fun syncWebUser(uid: String) {
        onWebUserSyncedCallback(uid.trim())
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
    val prefs = remember { context.getSharedPreferences("clinic_server_prefs", android.content.Context.MODE_PRIVATE) }

    val savedUrl = remember {
        val stored = prefs.getString("server_url", null)
        if (stored.isNullOrBlank() || stored in OLD_LOCAL_URLS) DEFAULT_CLINIC_URL else stored
    }

    var serverUrl by remember { mutableStateOf(savedUrl) }
    var urlInput by remember { mutableStateOf(savedUrl) }
    var webViewRef by remember { mutableStateOf<WebView?>(null) }
    var isLoading by remember { mutableStateOf(true) }
    var loadError by remember { mutableStateOf<String?>(null) }
    var filePathCallback by remember { mutableStateOf<ValueCallback<Array<Uri>>?>(null) }

    val session = remember { ServiceLocator.repository(context).getCachedSession() }
    var nativeUid by remember { mutableStateOf(session?.uid.orEmpty()) }
    var webSyncedUid by remember { mutableStateOf("") }

    val userEmail = session?.email?.takeIf { it.isNotBlank() } ?: phoneNumber
    val displayName = fullName.trim().ifBlank { userEmail.substringBefore("@").ifBlank { "Doctor" } }


    val fileChooserLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.GetMultipleContents()
    ) { uris ->
        filePathCallback?.onReceiveValue(uris.toTypedArray())
        filePathCallback = null
    }

    // The web page's microphone request waits here until Android's own microphone permission is answered,
    // so the first voice recording works instead of failing silently.
    var pendingMicRequest by remember { mutableStateOf<PermissionRequest?>(null) }
    val micPermissionLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.RequestPermission()
    ) { granted ->
        pendingMicRequest?.let { req ->
            if (granted) req.grant(arrayOf(PermissionRequest.RESOURCE_AUDIO_CAPTURE)) else req.deny()
        }
        pendingMicRequest = null
    }

    LaunchedEffect(serverUrl, isLoading, loadError) {
        if (isLoading && loadError == null) {
            delay(20000)
            if (isLoading && loadError == null) {
                webViewRef?.stopLoading()
                isLoading = false
                loadError = "Connection timed out. Check your internet connection and try again."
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
                                appContext = ctx.applicationContext,
                                onLogoutCallback = {
                                    post {
                                        nativeUid = ""
                                        webSyncedUid = ""
                                        onLogout()
                                    }
                                },
                                onWebUserSyncedCallback = { uidFromWeb ->
                                    post {
                                        val normalized = normalizeAccountKey(uidFromWeb)
                                        if (normalized.isBlank()) {
                                            if (webSyncedUid.isNotBlank() || nativeUid.isNotBlank()) {
                                                nativeUid = ""
                                                webSyncedUid = ""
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
                                if (request == null) return
                                if (!request.resources.contains(PermissionRequest.RESOURCE_AUDIO_CAPTURE)) {
                                    request.deny()
                                    return
                                }
                                val hasMic = ContextCompat.checkSelfPermission(
                                    context, android.Manifest.permission.RECORD_AUDIO
                                ) == PackageManager.PERMISSION_GRANTED
                                if (hasMic) {
                                    request.grant(arrayOf(PermissionRequest.RESOURCE_AUDIO_CAPTURE))
                                } else {
                                    pendingMicRequest?.deny()
                                    pendingMicRequest = request
                                    micPermissionLauncher.launch(android.Manifest.permission.RECORD_AUDIO)
                                }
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

                                // The page restores its own sign-in from the refresh cookie (see WebSession),
                                // so no token is injected here any more.
                                val userSyncSnippet = ""

                                val injectScript = """
                                    (function() {
                                        $userSyncSnippet

                                        function getActiveWebUid() {
                                            try {
                                                var raw = localStorage.getItem('mb_user');
                                                if (raw) {
                                                    var parsed = JSON.parse(raw);
                                                    var id = parsed.uid || parsed.id || parsed.email || '';
                                                    if (id) return String(id);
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

                                        syncUidToAndroid();
                                        setInterval(syncUidToAndroid, 1000);

                                    })();
                                """.trimIndent()

                                view?.evaluateJavascript(injectScript, null)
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
                    label = { Text("Server URL") },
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
                        nativeUid = ""
                        webSyncedUid = ""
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
    }
}
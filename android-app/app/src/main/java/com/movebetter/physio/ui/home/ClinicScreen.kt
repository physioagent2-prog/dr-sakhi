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
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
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
import androidx.compose.foundation.layout.requiredSize
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.key
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.content.ContextCompat
import com.movebetter.physio.R
import com.movebetter.physio.ui.theme.Ink
import com.movebetter.physio.ui.theme.BrightBlue
import com.movebetter.physio.ui.theme.Muted
import com.movebetter.physio.ui.theme.DeepBlue
import com.movebetter.physio.ui.theme.Page
import com.movebetter.physio.ui.theme.BrandBlue
import com.movebetter.physio.ui.theme.White
import kotlinx.coroutines.delay

/** `window.AndroidAuth` in the clinic pages: "Continue with Google" opens the browser (Google blocks WebViews). */
private class AndroidAuthBridge(private val onGoogle: () -> Unit) {
    @JavascriptInterface
    fun googleSignIn() = onGoogle()
}

// The clinic profile and first-time onboarding live in the web screens (frontend/js/clinic-profile.js).
private class AndroidBridge(
    private val appContext: android.content.Context,
    private val onLogoutCallback: () -> Unit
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

    /** Tells the page this app version can open the camera for "Scan paper" (older versions refuse it). */
    @JavascriptInterface
    fun hasCamera(): Boolean =
        appContext.packageManager.hasSystemFeature(PackageManager.FEATURE_CAMERA_ANY)

    @JavascriptInterface
    fun logout() {
        onLogoutCallback()
    }

    /** Older pages call this; nothing to do now that the page owns the sign-in. */
    @JavascriptInterface
    fun syncWebUser(@Suppress("UNUSED_PARAMETER") uid: String) = Unit
}


/** The one thing a page asks for, microphone or camera. Null for anything else, or for both at once (never used). */
private fun mediaResource(request: PermissionRequest): String? =
    request.resources.singleOrNull()?.takeIf {
        it == PermissionRequest.RESOURCE_AUDIO_CAPTURE || it == PermissionRequest.RESOURCE_VIDEO_CAPTURE
    }

/** The Dr. Sakhi mark (same artwork as the launcher icon) on its blue tile. */
@Composable
private fun LogoMark() {
    Box(
        Modifier.size(72.dp).clip(RoundedCornerShape(20.dp)).background(Brush.linearGradient(listOf(DeepBlue, BrightBlue))),
        contentAlignment = Alignment.Center
    ) {
        Image(painterResource(R.drawable.ic_launcher_foreground), contentDescription = "Dr. Sakhi",
            modifier = Modifier.requiredSize(108.dp))
    }
}

/**
 * The whole app: the clinic pages (sign-in included) in a WebView. [pageRequest] changes to reload the page,
 * e.g. after Google sign-in returns or after signing out.
 */
@SuppressLint("SetJavaScriptEnabled")
@Composable
fun ClinicScreen(
    pageRequest: String,
    clearOldCache: Boolean,
    onStartGoogleSignIn: () -> Unit,
    onSignedOut: () -> Unit
) {
    val context = LocalContext.current
    var webViewRef by remember { mutableStateOf<WebView?>(null) }
    var isLoading by remember { mutableStateOf(true) }
    var firstLoadDone by remember { mutableStateOf(false) }
    var loadError by remember { mutableStateOf<String?>(null) }
    var canGoBack by remember { mutableStateOf(false) }
    // Bumped when Android stops the page's renderer (low memory): a fresh WebView is made instead of the app closing.
    var webViewGeneration by remember { mutableStateOf(0) }
    var filePathCallback by remember { mutableStateOf<ValueCallback<Array<Uri>>?>(null) }

    val fileChooserLauncher = rememberLauncherForActivityResult(ActivityResultContracts.GetMultipleContents()) { uris ->
        filePathCallback?.onReceiveValue(uris.toTypedArray())
        filePathCallback = null
    }

    // The page's microphone (voice notes) or camera (scan paper) request waits here until Android's own permission
    // is answered, so the first recording or scan works instead of failing silently.
    var pendingMediaRequest by remember { mutableStateOf<PermissionRequest?>(null) }
    val mediaPermissionLauncher = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        pendingMediaRequest?.let { req ->
            val resource = mediaResource(req)
            if (granted && resource != null) req.grant(arrayOf(resource)) else req.deny()
        }
        pendingMediaRequest = null
    }

    // A new page request (Google sign-in finished, signed out): load it in the existing WebView.
    LaunchedEffect(pageRequest) {
        val wv = webViewRef ?: return@LaunchedEffect
        loadError = null
        isLoading = true
        wv.loadUrl(pageRequest)
    }

    LaunchedEffect(isLoading, loadError) {
        if (isLoading && loadError == null) {
            delay(25_000)
            if (isLoading && loadError == null) {
                webViewRef?.stopLoading()
                isLoading = false
                loadError = "The connection timed out."
            }
        }
    }

    // Also save cookies every few seconds while the app is open (a sign-in refresh replaces the cookie), so even a
    // sudden kill (low memory, phone restart) keeps the current sign-in.
    LaunchedEffect(Unit) {
        while (true) {
            delay(3_000)
            android.webkit.CookieManager.getInstance().flush()
        }
    }

    BackHandler(enabled = canGoBack) { webViewRef?.goBack() }

    Box(Modifier.fillMaxSize().background(Page).windowInsetsPadding(WindowInsets.safeDrawing)) {
        key(webViewGeneration) { AndroidView(
            modifier = Modifier.fillMaxSize(),
            factory = { ctx ->
                WebView(ctx).apply {
                    // Without this the page is measured as "wrap content", and its 100vh is 0: windows sized with vh disappear.
                    layoutParams = android.view.ViewGroup.LayoutParams(
                        android.view.ViewGroup.LayoutParams.MATCH_PARENT,
                        android.view.ViewGroup.LayoutParams.MATCH_PARENT
                    )
                    setBackgroundColor(android.graphics.Color.parseColor("#F4F8F7"))
                    settings.apply {
                        javaScriptEnabled = true
                        domStorageEnabled = true
                        allowFileAccess = false
                        allowContentAccess = true
                        mediaPlaybackRequiresUserGesture = false
                        useWideViewPort = true
                        loadWithOverviewMode = true
                        // The server answers "no-cache" for pages, so the newest screens always load.
                        cacheMode = WebSettings.LOAD_DEFAULT
                    }
                    // First start after installing an update: forget pages cached by the old version.
                    if (clearOldCache) clearCache(true)

                    addJavascriptInterface(AndroidAuthBridge { post { onStartGoogleSignIn() } }, "AndroidAuth")
                    addJavascriptInterface(AndroidBridge(ctx.applicationContext) { post { onSignedOut() } }, "AndroidBridge")

                    webChromeClient = object : WebChromeClient() {
                        override fun onPermissionRequest(request: PermissionRequest?) {
                            if (request == null) return
                            // Only our own server's pages may use the microphone or camera, one of them per request.
                            val resource = mediaResource(request)
                            val ours = Uri.parse(com.movebetter.physio.data.network.ApiConfig.SERVER_URL)
                            if (resource == null || request.origin?.host != ours.host) {
                                request.deny()
                                return
                            }
                            val permission = if (resource == PermissionRequest.RESOURCE_VIDEO_CAPTURE)
                                android.Manifest.permission.CAMERA else android.Manifest.permission.RECORD_AUDIO
                            if (ContextCompat.checkSelfPermission(context, permission) == PackageManager.PERMISSION_GRANTED) {
                                request.grant(arrayOf(resource))
                            } else {
                                pendingMediaRequest?.deny()
                                pendingMediaRequest = request
                                mediaPermissionLauncher.launch(permission)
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
                        override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                            val url = request?.url ?: return false
                            // Our own server stays in the app; other links (Google, mail, phone, maps) open outside.
                            val ours = url.toString().startsWith(com.movebetter.physio.data.network.ApiConfig.SERVER_URL)
                            if (ours) return false
                            return try {
                                ctx.startActivity(android.content.Intent(android.content.Intent.ACTION_VIEW, url))
                                true
                            } catch (_: Exception) {
                                false
                            }
                        }

                        override fun onReceivedError(view: WebView?, request: WebResourceRequest?, error: WebResourceError?) {
                            if (request?.isForMainFrame == true) {
                                isLoading = false
                                loadError = error?.description?.toString() ?: "Unable to reach the server."
                            }
                        }

                        override fun doUpdateVisitedHistory(view: WebView?, url: String?, isReload: Boolean) {
                            canGoBack = view?.canGoBack() == true
                        }

                        override fun onRenderProcessGone(view: WebView?, detail: android.webkit.RenderProcessGoneDetail?): Boolean {
                            // Without this, Android closes the whole app when the page's renderer stops.
                            android.util.Log.w("DrSakhi", "page renderer gone (crash=${detail?.didCrash()}); reopening the page")
                            if (webViewRef === view) webViewRef = null
                            (view?.parent as? android.view.ViewGroup)?.removeView(view)
                            view?.destroy()
                            isLoading = true
                            loadError = null
                            webViewGeneration++
                            return true
                        }

                        override fun onPageFinished(view: WebView?, url: String?) {
                            super.onPageFinished(view, url)
                            canGoBack = view?.canGoBack() == true
                            android.webkit.CookieManager.getInstance().flush()
                            if (loadError == null) {
                                isLoading = false
                                firstLoadDone = true
                            }
                        }
                    }

                    webViewRef = this
                    loadUrl(pageRequest)
                }
            }
        ) }

        // Opening the app: the logo on the same background as the pages, never an old or different screen.
        if (isLoading && loadError == null && !firstLoadDone) {
            Column(
                Modifier.fillMaxSize().background(Page),
                verticalArrangement = Arrangement.Center,
                horizontalAlignment = Alignment.CenterHorizontally
            ) {
                LogoMark()
                Spacer(Modifier.height(14.dp))
                Text("Dr. Sakhi", color = Ink, fontSize = 22.sp, fontWeight = FontWeight.Bold)
                Spacer(Modifier.height(22.dp))
                CircularProgressIndicator(color = BrandBlue, strokeWidth = 3.dp, modifier = Modifier.size(28.dp))
            }
        }

        loadError?.let { why ->
            Column(
                Modifier.fillMaxSize().background(Page).padding(28.dp),
                verticalArrangement = Arrangement.Center,
                horizontalAlignment = Alignment.CenterHorizontally
            ) {
                LogoMark()
                Spacer(Modifier.height(18.dp))
                Text("Can't reach the clinic server", color = Ink, fontSize = 21.sp, fontWeight = FontWeight.Bold)
                Spacer(Modifier.height(8.dp))
                Text(
                    "Check your internet connection and try again.\n($why)",
                    color = Muted, fontSize = 14.sp, textAlign = TextAlign.Center
                )
                Spacer(Modifier.height(22.dp))
                Button(
                    onClick = {
                        loadError = null
                        isLoading = true
                        webViewRef?.loadUrl(webViewRef?.url?.takeIf { it.startsWith("http") } ?: pageRequest)
                    },
                    modifier = Modifier.fillMaxWidth().height(52.dp),
                    shape = RoundedCornerShape(14.dp),
                    colors = ButtonDefaults.buttonColors(containerColor = BrandBlue)
                ) { Text("Try again", color = White, fontWeight = FontWeight.SemiBold, fontSize = 16.sp) }
            }
        }
    }
}

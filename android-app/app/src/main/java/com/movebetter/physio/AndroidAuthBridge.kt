package com.movebetter.physio

import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.activity.ComponentActivity
import org.json.JSONObject

/** `window.AndroidAuth` inside the clinic WebView. */
class AndroidAuthBridge(
    private val activity: ComponentActivity,
    private val webView: WebView
) {

    @JavascriptInterface
    fun googleSignIn() {
        val msg = JSONObject.quote("Google Sign-In is coming soon. Please sign in with email and password.")
        activity.runOnUiThread {
            webView.evaluateJavascript(
                "if (typeof setAlert === 'function') setAlert('login-alert', 'info', $msg);", null
            )
        }
    }
}

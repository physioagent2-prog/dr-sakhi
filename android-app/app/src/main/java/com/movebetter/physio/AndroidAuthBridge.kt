package com.movebetter.physio

import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.activity.ComponentActivity
import com.movebetter.physio.di.ServiceLocator

/** `window.AndroidAuth` inside the clinic WebView. Google blocks sign-in inside WebViews, so it opens the browser. */
class AndroidAuthBridge(
    private val activity: ComponentActivity,
    @Suppress("unused") private val webView: WebView
) {

    @JavascriptInterface
    fun googleSignIn() {
        activity.runOnUiThread {
            ServiceLocator.repository(activity.applicationContext).startGoogleSignIn(activity)
        }
    }
}

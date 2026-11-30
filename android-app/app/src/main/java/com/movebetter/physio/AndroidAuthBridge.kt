package com.movebetter.physio

import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.activity.ComponentActivity
import androidx.credentials.CredentialManager
import androidx.credentials.GetCredentialRequest
import androidx.lifecycle.lifecycleScope
import com.google.android.libraries.identity.googleid.GetGoogleIdOption
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential
import kotlinx.coroutines.launch
import org.json.JSONObject

class AndroidAuthBridge(
    private val activity: ComponentActivity,
    private val webView: WebView
) {

    @JavascriptInterface
    fun googleSignIn() {
        activity.runOnUiThread {
            activity.lifecycleScope.launch {
                try {
                    val credentialManager = CredentialManager.create(activity)

                    val option = GetGoogleIdOption.Builder()
                        .setFilterByAuthorizedAccounts(false)
                        .setServerClientId("211694677119-ajfuoi5g4uqsatu3onometgn6up9ndoi.apps.googleusercontent.com.apps.googleusercontent.com")
                        .build()

                    val request = GetCredentialRequest.Builder()
                        .addCredentialOption(option)
                        .build()

                    val result = credentialManager.getCredential(activity, request)
                    val cred = GoogleIdTokenCredential.createFrom(result.credential.data)

                    webView.evaluateJavascript(
                        "window.onNativeGoogleToken('${cred.idToken}')", null
                    )
                } catch (e: Exception) {
                    val msg = JSONObject.quote(
                        "[" + e.javaClass.simpleName + "] " + (e.message ?: "Google sign-in failed")
                    )
                    webView.evaluateJavascript("alert($msg)", null)
                }
            }
        }
    }
}
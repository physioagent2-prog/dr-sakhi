package com.drsakhi.app

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.CompositionLocalProvider
import com.drsakhi.app.ui.DrSakhiRoot
import com.drsakhi.app.ui.theme.DrSakhiTheme

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        val deps = (application as DrSakhiApp).deps
        setContent {
            DrSakhiTheme {
                CompositionLocalProvider(LocalDeps provides deps) {
                    DrSakhiRoot()
                }
            }
        }
    }
}

package com.drsakhi.app.ui

import android.graphics.Bitmap
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.isRoot
import androidx.compose.ui.test.onLast
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.drsakhi.app.AppDeps
import com.drsakhi.app.LocalDeps
import com.drsakhi.app.fake.FakeClinicApi
import com.drsakhi.app.ui.theme.DrSakhiTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

/**
 * Renders the main screens to PNG files in app/build/screenshots, with demo data from the fake backend.
 * Used to show what the app looks like without a phone.
 */
@RunWith(AndroidJUnit4::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w393dp-h852dp-xxhdpi")
class ScreenshotTest {
    @get:Rule val rule = createComposeRule()

    private val outDir = File(System.getProperty("screenshotDir") ?: "build/screenshots").apply { mkdirs() }

    private fun launch(deps: AppDeps) = rule.setContent {
        DrSakhiTheme { CompositionLocalProvider(LocalDeps provides deps) { DrSakhiRoot() } }
    }

    private fun shot(name: String, lastRoot: Boolean = false) {
        rule.waitForIdle()
        val node = if (lastRoot) rule.onAllNodes(isRoot()).onLast() else rule.onRoot()
        val bitmap = node.captureToImage().asAndroidBitmap()
        File(outDir, "$name.png").outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    @Test fun signIn() {
        launch(FakeClinicApi.deps())
        shot("01-sign-in")
        rule.onNodeWithTag("goSignup").performClick()
        shot("02-create-account")
    }

    @Test fun mainScreens() {
        val api = FakeClinicApi()
        launch(FakeClinicApi.deps(api, signedIn = true))
        shot("03-dashboard")
        rule.onNodeWithTag("tab:patients").performClick()
        shot("04-patients")
        rule.onNodeWithTag("addPatient").performClick()
        shot("04b-register-patient")
        rule.onNodeWithTag("back").performClick()
        rule.onNodeWithTag("patient:Ravi Kumar").performClick()
        shot("05-patient-overview")
        rule.onNodeWithTag("ptab:Assessment").performClick()
        shot("06-assessment")
        rule.onNodeWithTag("ptab:Treatment Plan").performClick()
        shot("07-treatment-plan")
        rule.onNodeWithTag("back").performClick()
        rule.onNodeWithTag("tab:appointments").performClick()
        shot("08-appointments")
        rule.onNodeWithTag("edit:a2").performClick()
        shot("09-appointment-form")
        rule.onNodeWithTag("back").performClick()
        rule.onNodeWithTag("tab:pick-assess").performClick()
        shot("09b-assess-pick-patient")
        rule.onNodeWithTag("tab:more").performClick()
        shot("09c-more-menu", lastRoot = true)
        rule.onNodeWithTag("more:assistant").performClick()
        rule.onNodeWithTag("chatInput").performTextInput("Home exercises for knee pain?")
        rule.onNodeWithTag("chatSend").performClick()
        shot("10-assistant")
        rule.onNodeWithTag("tab:more").performClick()
        rule.onNodeWithTag("more:account").performClick()
        shot("11-account")
    }
}

package com.drsakhi.app

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.drsakhi.app.fake.FakeClinicApi
import com.drsakhi.app.ui.DrSakhiRoot
import com.drsakhi.app.ui.theme.DrSakhiTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** Runs on a real device or emulator: sign in, then move between the main tabs. */
@RunWith(AndroidJUnit4::class)
class SmokeTest {
    @get:Rule val rule = createComposeRule()

    @Test fun signInAndBrowseTabs() {
        rule.setContent {
            DrSakhiTheme {
                CompositionLocalProvider(LocalDeps provides FakeClinicApi.deps()) { DrSakhiRoot() }
            }
        }
        rule.onNodeWithTag("email").performTextInput("demo@example.com")
        rule.onNodeWithTag("password").performTextInput("Demo1234")
        rule.onNodeWithTag("signIn").performClick()
        rule.waitForIdle()
        rule.onNodeWithText("Today's schedule").assertIsDisplayed()

        rule.onNodeWithTag("tab:patients").performClick()
        rule.onNodeWithTag("patient:Ravi Kumar").assertIsDisplayed()
        rule.onNodeWithTag("tab:appointments").performClick()
        rule.onNodeWithText("Meera Shah").assertIsDisplayed()
        rule.onNodeWithTag("tab:more").performClick()
        rule.onNodeWithTag("more:account").performClick()
        rule.onNodeWithTag("signOut").assertIsDisplayed()
    }
}

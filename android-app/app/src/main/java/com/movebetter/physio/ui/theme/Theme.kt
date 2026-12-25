package com.movebetter.physio.ui.theme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
private val Scheme = lightColorScheme(primary = BrandBlue, onPrimary = White, secondary = Cyan, background = Page, onBackground = Ink, surface = White, onSurface = Ink, error = androidx.compose.ui.graphics.Color(0xFFB3261E))
@Composable fun MoveBetterTheme(content: @Composable () -> Unit) { MaterialTheme(colorScheme = Scheme, content = content) }

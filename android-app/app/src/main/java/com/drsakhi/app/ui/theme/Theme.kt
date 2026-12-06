package com.drsakhi.app.ui.theme

import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Shapes
import androidx.compose.material3.Typography
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.drsakhi.app.R

// Same palette as the web app (web/src/styles.css).
val Navy = Color(0xFF1B3A5C)
val NavyDark = Color(0xFF142A42)
val Cyan = Color(0xFF3AAECC)
val CyanLight = Color(0xFFE8F6FA)
val Mid = Color(0xFF2A7FA8)
val Bg = Color(0xFFF3F7FA)
val Chip = Color(0xFFE8F6FA)
val Line = Color(0xFFD5E0E8)
val FieldLine = Color(0xFFCFD8DE)
val SurfaceSoft = Color(0xFFF6FAFC)
val TextColor = Color(0xFF0F172A)
val Muted = Color(0xFF64748B)
val Border = Color(0xFFE2E8F0)
val Danger = Color(0xFFC0392B)
val Success = Color(0xFF2F7D32)
val Warn = Color(0xFFB26A00)

private val Inter = FontFamily(
    Font(R.font.inter_regular, FontWeight.Normal),
    Font(R.font.inter_medium, FontWeight.Medium),
    Font(R.font.inter_semibold, FontWeight.SemiBold),
    Font(R.font.inter_bold, FontWeight.Bold),
)

private val AppTypography = Typography().run {
    copy(
        displayLarge = displayLarge.copy(fontFamily = Inter),
        displayMedium = displayMedium.copy(fontFamily = Inter),
        displaySmall = displaySmall.copy(fontFamily = Inter),
        headlineLarge = headlineLarge.copy(fontFamily = Inter, fontWeight = FontWeight.Bold),
        headlineMedium = headlineMedium.copy(fontFamily = Inter, fontWeight = FontWeight.Bold),
        headlineSmall = headlineSmall.copy(fontFamily = Inter, fontWeight = FontWeight.SemiBold),
        titleLarge = titleLarge.copy(fontFamily = Inter, fontWeight = FontWeight.SemiBold),
        titleMedium = titleMedium.copy(fontFamily = Inter, fontWeight = FontWeight.SemiBold),
        titleSmall = titleSmall.copy(fontFamily = Inter, fontWeight = FontWeight.SemiBold),
        bodyLarge = bodyLarge.copy(fontFamily = Inter),
        bodyMedium = bodyMedium.copy(fontFamily = Inter),
        bodySmall = bodySmall.copy(fontFamily = Inter),
        labelLarge = labelLarge.copy(fontFamily = Inter, fontWeight = FontWeight.SemiBold),
        labelMedium = labelMedium.copy(fontFamily = Inter),
        labelSmall = labelSmall.copy(fontFamily = Inter),
    )
}

private val Colors = lightColorScheme(
    primary = Navy,
    onPrimary = Color.White,
    primaryContainer = CyanLight,
    onPrimaryContainer = NavyDark,
    secondary = Mid,
    onSecondary = Color.White,
    secondaryContainer = CyanLight,
    onSecondaryContainer = Navy,
    tertiary = Cyan,
    background = Bg,
    onBackground = TextColor,
    surface = Color.White,
    onSurface = TextColor,
    surfaceVariant = Bg,
    onSurfaceVariant = Muted,
    surfaceContainer = Color.White,
    surfaceContainerLow = Color.White,
    surfaceContainerHigh = Color.White,
    surfaceContainerHighest = Bg,
    outline = FieldLine,
    outlineVariant = Border,
    error = Danger,
)

@Composable
fun DrSakhiTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = Colors,
        typography = AppTypography,
        shapes = Shapes(
            extraSmall = RoundedCornerShape(12.dp),
            small = RoundedCornerShape(8.dp),
            medium = RoundedCornerShape(12.dp),
            large = RoundedCornerShape(16.dp),
        ),
        content = content,
    )
}

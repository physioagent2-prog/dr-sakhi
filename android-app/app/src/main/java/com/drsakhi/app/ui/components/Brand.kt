package com.drsakhi.app.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.drsakhi.app.ui.theme.Cyan
import com.drsakhi.app.ui.theme.Mid
import com.drsakhi.app.ui.theme.Navy

// Look carried over from the earlier Android app and web app.

/** Navy tile with "DS / PT", as on the old sign-in screen. */
@Composable
fun LogoMark(modifier: Modifier = Modifier, compact: Boolean = false) {
    Box(
        modifier.size(if (compact) 42.dp else 58.dp).background(Navy, RoundedCornerShape(if (compact) 12.dp else 17.dp)),
        contentAlignment = Alignment.Center,
    ) {
        Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
            Text("DS", color = Cyan, fontSize = if (compact) 15.sp else 20.sp, fontWeight = FontWeight.ExtraBold, lineHeight = 18.sp)
            Text("PT", color = Color.White, fontSize = if (compact) 9.sp else 11.sp, fontWeight = FontWeight.Bold, lineHeight = 12.sp)
        }
    }
}

/** Sky-blue "DS" box from the old web header. */
@Composable
fun HeaderLogo(modifier: Modifier = Modifier) {
    Box(
        modifier
            .size(40.dp)
            .background(Brush.linearGradient(listOf(Color(0xFF0EA5E9), Color(0xFF0284C7))), RoundedCornerShape(8.dp)),
        contentAlignment = Alignment.Center,
    ) {
        Text("DS", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 13.sp)
    }
}

val BrandGradient = Brush.horizontalGradient(listOf(Navy, Mid, Cyan))

/** Navy → blue → cyan button from the old sign-in screen. */
@Composable
fun GradientButton(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    loading: Boolean = false,
    enabled: Boolean = true,
) {
    Button(
        onClick = onClick,
        enabled = enabled && !loading,
        modifier = modifier.height(54.dp),
        shape = RoundedCornerShape(16.dp),
        colors = ButtonDefaults.buttonColors(containerColor = Mid, disabledContainerColor = Mid.copy(alpha = .5f)),
        contentPadding = PaddingValues(0.dp),
    ) {
        Box(
            Modifier.fillMaxSize().background(if (enabled) BrandGradient else Brush.horizontalGradient(listOf(Mid.copy(alpha = .5f), Mid.copy(alpha = .5f))), RoundedCornerShape(16.dp)),
            contentAlignment = Alignment.Center,
        ) {
            if (loading) {
                CircularProgressIndicator(color = Color.White, strokeWidth = 2.dp, modifier = Modifier.size(22.dp))
            } else {
                Text(text, color = Color.White, fontWeight = FontWeight.Bold, fontSize = 16.sp)
            }
        }
    }
}

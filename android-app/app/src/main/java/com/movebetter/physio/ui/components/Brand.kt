package com.movebetter.physio.ui.components
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.movebetter.physio.ui.theme.*
/** The Dr. Sakhi mark (same artwork as the launcher icon) on its navy-to-blue tile. */
@Composable fun LogoMark(modifier: Modifier = Modifier, compact: Boolean = false) {
    val size = if (compact) 42.dp else 64.dp
    Box(
        modifier.size(size).clip(RoundedCornerShape(if (compact) 12.dp else 18.dp))
            .background(Brush.linearGradient(listOf(Navy, MidBlue))),
        contentAlignment = Alignment.Center
    ) {
        // The 108-unit adaptive artwork has its mark in the middle 66 units; scale it up to fill the tile.
        androidx.compose.foundation.Image(
            painter = androidx.compose.ui.res.painterResource(com.movebetter.physio.R.drawable.ic_launcher_foreground),
            contentDescription = "Dr. Sakhi",
            modifier = Modifier.requiredSize(size * 1.5f)
        )
    }
}
@Composable fun GradientButton(text: String, loading: Boolean, enabled: Boolean, onClick: () -> Unit, modifier: Modifier = Modifier) {
    androidx.compose.material3.Button(onClick = onClick, enabled = enabled && !loading, modifier = modifier.height(56.dp), shape = RoundedCornerShape(16.dp), colors = androidx.compose.material3.ButtonDefaults.buttonColors(containerColor = MidBlue, disabledContainerColor = MidBlue.copy(alpha = .5f)), contentPadding = PaddingValues(0.dp)) {
        Box(Modifier.fillMaxSize().alpha(if (enabled && !loading) 1f else if (loading) .9f else .45f).background(Brush.horizontalGradient(listOf(Navy, MidBlue, Cyan)), RoundedCornerShape(16.dp)), contentAlignment = Alignment.Center) {
            if (loading) androidx.compose.material3.CircularProgressIndicator(color = White, strokeWidth = 2.dp, modifier = Modifier.size(22.dp)) else Text(text, color = White, fontWeight = FontWeight.Bold, fontSize = 16.sp)
        }
    }
}

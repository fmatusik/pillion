package dev.pillion.app.ui

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

/**
 * Always dark, with few and strong colours: the screen is read at a glance, in sunlight and at night.
 * Green answers, red ends, amber means that the app is about to act or has been switched on.
 */
object Colors {
    val background = Color(0xFF0B0D0C)
    val surface = Color(0xFF1A1F1C)
    val text = Color(0xFFF4F7F5)
    val muted = Color(0xFFB4BFB9)
    val answer = Color(0xFF1B7F37)
    val end = Color(0xFFC62828)
    val active = Color(0xFFFFC400)
    val onActive = Color(0xFF1A1400)
}

@Composable
fun PillionTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = darkColorScheme(
            primary = Colors.active,
            onPrimary = Colors.onActive,
            background = Colors.background,
            onBackground = Colors.text,
            surface = Colors.background,
            onSurface = Colors.text,
            onSurfaceVariant = Colors.muted,
            surfaceVariant = Colors.surface,
        ),
        content = content,
    )
}

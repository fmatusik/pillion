package dev.pillion.app.ui

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.LocalTextStyle
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.Hyphens
import androidx.compose.ui.text.style.LineBreak
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import dev.pillion.app.R

/** The quiet frame: a soft, pearly base and nearly black or white lines and text. Follows the phone's dark theme. */
@Immutable
class Palette(
    val isDark: Boolean,
    val base: Color,
    val glow: List<Color>,
    /** A calm field on the base, for what is switched off. */
    val paper: Color,
    val ink: Color,
    val muted: Color,
    val line: Color,
)

private val Mint = Color(0xFFBFEBDD)
private val Pink = Color(0xFFECC6DB)
private val Mist = Color(0xFFC8C3D4)
private val Periwinkle = Color(0xFFA9A7EE)
private val Lilac = Color(0xFFCDB6F3)

private val Light = Color(0xFF111111).let { ink ->
    Palette(
        isDark = false,
        base = Mist,
        glow = listOf(Mint, Pink, Periwinkle, Lilac, Mint),
        paper = Color.White.copy(alpha = 0.34f),
        ink = ink,
        muted = ink.copy(alpha = 0.7f),
        line = ink.copy(alpha = 0.3f),
    )
}

private val Dark = Color(0xFFECECF1).let { ink ->
    Palette(
        isDark = true,
        base = Color(0xFF0E0F13),
        glow = listOf(Mint, Pink, Periwinkle, Lilac, Mint).map { it.copy(alpha = 0.15f) },
        paper = Color(0xFF16181E).copy(alpha = 0.8f),
        ink = ink,
        muted = ink.copy(alpha = 0.7f),
        line = ink.copy(alpha = 0.3f),
    )
}

/**
 * The loud content: flat fields, always with [ink] on them, in both themes. Lime answers and means "on", red ends a
 * call, violet stands for the app itself: its countdown and its buttons.
 */
object Accent {
    val lime = Color(0xFFAACC00)
    val red = Color(0xFFF0321E)
    val violet = Color(0xFFC77DFF)
    val cobalt = Color(0xFF3A35B8)
    val rose = Color(0xFFFF4D6D)
    val ink = Color(0xFF111111)
}

val LocalPalette = staticCompositionLocalOf { Light }

val FieldShape = RoundedCornerShape(10.dp)

private val Archivo = FontFamily(
    Font(R.font.archivo_medium, FontWeight.Medium),
    Font(R.font.archivo_bold, FontWeight.Bold),
)

object Type {
    /** Japanese and Korean break between words, as the other languages do. */
    private val Lines = LineBreak(LineBreak.Strategy.HighQuality, LineBreak.Strictness.Strict, LineBreak.WordBreak.Phrase)

    /** Everything that has to be read. */
    val text = TextStyle(fontFamily = Archivo, fontWeight = FontWeight.Medium, fontSize = 18.sp, lineHeight = 1.35.em, lineBreak = Lines)
    val name = TextStyle(
        fontFamily = Archivo, fontWeight = FontWeight.Bold, lineHeight = 1.05.em, lineBreak = Lines, hyphens = Hyphens.Auto,
    )

    /** Short words that work as a picture: the state and the actions. */
    val poster = TextStyle(
        fontFamily = FontFamily(Font(R.font.archivo_expanded_black, FontWeight.Black)),
        fontWeight = FontWeight.Black,
        lineHeight = 1.em,
        letterSpacing = (-0.02).em,
    )

    /** Labels and navigation, in capitals. */
    val label = TextStyle(
        fontFamily = FontFamily(Font(R.font.jetbrains_mono_medium, FontWeight.Medium)),
        fontWeight = FontWeight.Medium,
        fontSize = 13.sp,
        letterSpacing = 0.08.em,
    )
}

@Composable
fun PillionTheme(content: @Composable () -> Unit) {
    val palette = if (isSystemInDarkTheme()) Dark else Light
    val colors = if (palette.isDark) darkColorScheme() else lightColorScheme()
    MaterialTheme(
        colorScheme = colors.copy(
            primary = palette.ink,
            onPrimary = palette.base,
            background = palette.base,
            onBackground = palette.ink,
            surface = Color.Transparent,
            onSurface = palette.ink,
            onSurfaceVariant = palette.muted,
            outline = palette.line,
            // Red text is hard to read on the pearly base, so errors are told in words.
            error = palette.ink,
        ),
    ) {
        CompositionLocalProvider(
            LocalPalette provides palette,
            LocalTextStyle provides Type.text.copy(color = palette.ink),
            content = content,
        )
    }
}

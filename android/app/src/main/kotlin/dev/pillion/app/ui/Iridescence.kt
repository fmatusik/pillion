package dev.pillion.app.ui

import android.graphics.Bitmap
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.LinearOutSlowInEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.FilterQuality
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.ImageShader
import androidx.compose.ui.graphics.ShaderBrush
import androidx.compose.ui.graphics.TileMode
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.unit.IntSize
import kotlin.math.cos
import kotlin.math.roundToInt
import kotlin.math.sin
import kotlin.random.Random

/** Where a spot of light rests, how far it wanders, and how large it is, as parts of the width and height. */
private class Spot(val x: Float, val y: Float, val reach: Float, val radius: Float, val phase: Float)

private val Spots = listOf(
    Spot(0.05f, 0.10f, 0.16f, 0.80f, 0.0f),
    Spot(1.00f, 0.22f, 0.18f, 0.80f, 1.7f),
    Spot(0.95f, 0.88f, 0.14f, 0.85f, 3.1f),
    Spot(0.05f, 0.72f, 0.20f, 0.70f, 4.4f),
    Spot(0.45f, 1.05f, 0.12f, 0.60f, 5.6f),
)

/**
 * The mother-of-pearl base. The colours flow when [occasion] changes and then come to rest: the phone sits in a mount
 * for hours, and an endless animation would heat it and distract the rider.
 */
@Composable
fun Iridescence(occasion: Any?) {
    val palette = LocalPalette.current
    val drift = remember { Animatable(0f) }
    LaunchedEffect(occasion) {
        drift.animateTo(drift.targetValue + 1.2f, tween(durationMillis = 7_000, easing = LinearOutSlowInEasing))
    }
    val grain = remember { grainBrush() }
    val pearl = remember(palette) { Pearl(palette) }
    Canvas(Modifier.fillMaxSize()) {
        // Stretching the tiny picture is what blurs it.
        drawImage(
            pearl.paint(drift.value),
            dstSize = IntSize(size.width.roundToInt(), size.height.roundToInt()),
            filterQuality = FilterQuality.Low,
        )
        drawRect(grain)
    }
}

/** Mixes the spots on a picture of a few thousand pixels. Full-screen gradients would cost far more on every frame. */
private class Pearl(private val palette: Palette) {
    private val pixels = IntArray(WIDTH * HEIGHT)
    private val bitmap = Bitmap.createBitmap(WIDTH, HEIGHT, Bitmap.Config.ARGB_8888)
    private val image = bitmap.asImageBitmap()

    fun paint(drift: Float): ImageBitmap {
        val centers = Spots.map { spot ->
            val angle = drift + spot.phase
            Offset(spot.x + spot.reach * cos(angle), spot.y + spot.reach * 0.6f * sin(angle))
        }
        for (y in 0 until HEIGHT) for (x in 0 until WIDTH) {
            var red = palette.base.red
            var green = palette.base.green
            var blue = palette.base.blue
            centers.forEachIndexed { index, center ->
                val dx = (x + 0.5f) / WIDTH - center.x
                val dy = (y + 0.5f) / HEIGHT - center.y
                val near = 1f - (dx * dx + dy * dy) / (Spots[index].radius * Spots[index].radius)
                if (near > 0f) {
                    val glow = palette.glow[index]
                    val share = near * near * glow.alpha
                    red += (glow.red - red) * share
                    green += (glow.green - green) * share
                    blue += (glow.blue - blue) * share
                }
            }
            pixels[y * WIDTH + x] = Color(red, green, blue).toArgb()
        }
        bitmap.setPixels(pixels, 0, WIDTH, 0, 0, WIDTH, HEIGHT)
        return image
    }

    private companion object {
        const val WIDTH = 48
        const val HEIGHT = 96
    }
}

/** About 4 % of noise. It also hides the steps in the slow gradients. */
private fun grainBrush(): ShaderBrush {
    val side = 160
    val random = Random(7)
    val pixels = IntArray(side * side) {
        val alpha = random.nextInt(0, 22)
        (alpha shl 24) or if (random.nextBoolean()) 0xFFFFFF else 0x000000
    }
    val bitmap = Bitmap.createBitmap(pixels, side, side, Bitmap.Config.ARGB_8888)
    return ShaderBrush(ImageShader(bitmap.asImageBitmap(), TileMode.Repeated, TileMode.Repeated))
}

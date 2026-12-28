package dev.pillion.app.ui

import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.clipPath
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp

/** A technical label in capitals. */
@Composable
fun Label(text: String, modifier: Modifier = Modifier, color: Color = LocalPalette.current.muted, size: TextUnit = 13.sp) =
    Text(text.uppercase(), modifier, style = Type.label.copy(color = color, fontSize = size))

/** A code that decorates. Screen readers skip it, and nothing depends on reading it. */
@Composable
fun Code(text: String, modifier: Modifier = Modifier, color: Color = LocalPalette.current.muted) =
    Label(text, modifier.clearAndSetSemantics {}, color, size = 11.sp)

/** Large characters, one under another, that repeat in Japanese what the field says anyway. */
@Composable
fun Kanji(text: String, color: Color, size: TextUnit, modifier: Modifier = Modifier) = Text(
    text.toList().joinToString("\n"),
    modifier.clearAndSetSemantics {},
    style = Type.poster.copy(color = color, fontSize = size, lineHeight = 1.02.em),
)

@Composable
fun Hairline(modifier: Modifier = Modifier) = Box(modifier.fillMaxWidth().height(1.dp).background(LocalPalette.current.line))

/** An action of lower rank: a word on a thin line, with a full-size touch area. */
@Composable
fun TextAction(text: String, enabled: Boolean = true, modifier: Modifier = Modifier, onClick: () -> Unit) {
    val palette = LocalPalette.current
    Box(
        modifier.heightIn(min = 52.dp).clickable(enabled, role = Role.Button, onClick = onClick),
        contentAlignment = Alignment.CenterStart,
    ) {
        val color = if (enabled) palette.ink else palette.muted
        Label(
            text,
            Modifier.drawBehind {
                val y = size.height + 5.dp.toPx()
                drawLine(color, Offset(0f, y), Offset(size.width, y), 1.dp.toPx())
            },
            color,
            size = 14.sp,
        )
    }
}

/** The one main action of a screen: a flat field of colour. */
@Composable
fun FieldAction(text: String, enabled: Boolean = true, modifier: Modifier = Modifier, onClick: () -> Unit) {
    val palette = LocalPalette.current
    Box(
        modifier
            .heightIn(min = 52.dp)
            .clip(FieldShape)
            .background(if (enabled) Accent.violet else palette.paper)
            .clickable(enabled, role = Role.Button, onClick = onClick)
            .padding(horizontal = 18.dp),
        contentAlignment = Alignment.Center,
    ) { Label(text, color = if (enabled) Accent.ink else palette.muted, size = 14.sp) }
}

/** Measuring marks in the corners of a field that has no fill of its own. */
fun DrawScope.cropMarks(color: Color) {
    val length = 14.dp.toPx()
    val inset = 10.dp.toPx()
    val box = Rect(Offset(inset, inset), Size(size.width - 2 * inset, size.height - 2 * inset))
    for ((corner, x, y) in listOf(
        Triple(box.topLeft, 1f, 1f), Triple(box.topRight, -1f, 1f),
        Triple(box.bottomLeft, 1f, -1f), Triple(box.bottomRight, -1f, -1f),
    )) {
        drawLine(color, corner, corner + Offset(length * x, 0f), 1.dp.toPx())
        drawLine(color, corner, corner + Offset(0f, length * y), 1.dp.toPx())
    }
}

enum class LinkShape { APART, TOUCHING, JOINED }

/** The sign of Pillion: two phones on one axis. They drift apart when the link is lost and overlap when it works. */
@Composable
fun LinkGlyph(shape: LinkShape, problem: Boolean, modifier: Modifier = Modifier) {
    val palette = LocalPalette.current
    val gap by animateFloatAsState(
        when (shape) {
            LinkShape.APART -> 2.9f
            LinkShape.TOUCHING -> 2f
            LinkShape.JOINED -> 1.1f
        },
        spring(dampingRatio = Spring.DampingRatioLowBouncy, stiffness = 40f),
        label = "gap",
    )
    Canvas(modifier.size(76.dp, 40.dp)) {
        val stroke = Stroke(1.5.dp.toPx())
        val radius = 13.dp.toPx()
        val left = center - Offset(radius * gap / 2, 0f)
        val right = center + Offset(radius * gap / 2, 0f)
        val dashes = PathEffect.dashPathEffect(floatArrayOf(3.dp.toPx(), 3.dp.toPx()))
        drawLine(palette.line, Offset(0f, center.y), Offset(size.width, center.y), 1.dp.toPx(), pathEffect = dashes)
        clipPath(Path().apply { addOval(Rect(left, radius)) }) { drawCircle(palette.ink, radius, right) }
        drawCircle(palette.ink, radius, left, style = stroke)
        drawCircle(palette.ink, radius, right, style = stroke)
        if (problem) drawRect(Accent.red, Offset(size.width - 10.dp.toPx(), 0f), Size(10.dp.toPx(), 10.dp.toPx()))
    }
}

/** A circle for yes and a cross for no, as on Japanese signs: told apart without reading and without colours. */
enum class Symbol { CIRCLE, CROSS }

fun DrawScope.symbol(symbol: Symbol, color: Color, center: Offset, radius: Float, width: Float) {
    when (symbol) {
        Symbol.CIRCLE -> drawCircle(color, radius, center, style = Stroke(width))
        Symbol.CROSS -> {
            val arm = radius * 0.86f
            drawLine(color, center + Offset(-arm, -arm), center + Offset(arm, arm), width)
            drawLine(color, center + Offset(arm, -arm), center + Offset(-arm, arm), width)
        }
    }
}

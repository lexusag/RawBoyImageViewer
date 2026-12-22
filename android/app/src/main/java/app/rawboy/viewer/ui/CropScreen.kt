package app.rawboy.viewer.ui

import android.graphics.Bitmap
import android.graphics.Matrix
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.requiredSize
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.RotateLeft
import androidx.compose.material.icons.filled.RotateRight
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Flip
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathFillType
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.rawboy.viewer.core.CropAspect
import app.rawboy.viewer.core.CropHandle
import app.rawboy.viewer.core.CropMath
import app.rawboy.viewer.core.CropRect
import app.rawboy.viewer.core.Orientation
import app.rawboy.viewer.data.PhotoWithCull
import app.rawboy.viewer.imaging.ImageRepository
import app.rawboy.viewer.sources.PhotoSource
import kotlin.math.min

/**
 * The crop tool, as the Mac's: the whole photo with the crop's frame on it, handles at the corners and edges, a drag
 * inside moves it; aspect ratios with an upright / sideways switch; turn and flip. Done keeps the turn and the crop
 * (in the photo's sidecar where the folder can be written).
 */
@Composable
fun CropScreen(
    photo: PhotoWithCull,
    photoSource: PhotoSource,
    images: ImageRepository,
    onDone: (Orientation, CropRect?) -> Unit,
    onCancel: () -> Unit,
) {
    BackHandler(onBack = onCancel)
    // The photo as saved (turned, not cropped); the tool's own turns are applied on top on screen.
    val loaded by produceState<Bitmap?>(null, photo.id) {
        value = images.loadUncroppedBitmap(photoSource, photo, 2048)
    }
    var turn by remember { mutableStateOf(photo.turn) }
    var crop by remember { mutableStateOf(photo.crop?.insideFrame ?: CropRect.FULL) }
    var aspect by remember { mutableStateOf(CropAspect.FREE) }
    var portrait by remember { mutableStateOf(false) }

    val shown = remember(loaded, turn) {
        loaded?.let { b -> transformed(b, photo.turn.inverse.then(turn)) }
    }
    val fw = shown?.width?.toDouble() ?: 1.0
    val fh = shown?.height?.toDouble() ?: 1.0
    val ratio = aspect.ratio(fw, fh, portrait)

    fun turnBy(q: Int) {
        turn = turn.then(Orientation(quarterTurns = q))
        crop = CropMath.rotate(crop, q)
        if (aspect != CropAspect.FREE && aspect != CropAspect.SQUARE) portrait = !portrait
    }

    Column(Modifier.fillMaxSize().background(DarkroomColours.InkBlack)) {
        Surface(color = DarkroomColours.GraphiteSurface) {
            Row(
                Modifier.fillMaxWidth().statusBarsPadding().padding(horizontal = 4.dp, vertical = 2.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                IconButton(onClick = onCancel) {
                    Icon(Icons.Default.Close, contentDescription = "Cancel", tint = DarkroomColours.PaperWhite)
                }
                Text(
                    "Crop · ${photo.fileName}",
                    color = DarkroomColours.PaperWhite,
                    fontSize = 14.sp,
                    maxLines = 1,
                    modifier = Modifier.weight(1f),
                )
                TextButton(onClick = {
                    turn = Orientation.UP
                    crop = CropRect.FULL
                    aspect = CropAspect.FREE
                }) { Text("Reset", color = DarkroomColours.AshMuted) }
                Button(
                    onClick = { onDone(turn, crop.takeUnless { it.isFull }) },
                    colors = ButtonDefaults.buttonColors(
                        containerColor = DarkroomColours.SafelightAmber,
                        contentColor = DarkroomColours.AmberInk,
                    ),
                ) { Text("Done") }
            }
        }
        BoxWithConstraints(
            Modifier.weight(1f).fillMaxWidth().padding(20.dp),
            contentAlignment = Alignment.Center,
        ) {
            val b = shown
            if (b == null) {
                CircularProgressIndicator(color = DarkroomColours.SafelightAmber)
            } else {
                val density = LocalDensity.current
                val boxW = constraints.maxWidth.toFloat()
                val boxH = constraints.maxHeight.toFloat()
                val s = min(boxW / b.width, boxH / b.height)
                val w = b.width * s
                val h = b.height * s
                Box(Modifier.requiredSize(with(density) { w.toDp() }, with(density) { h.toDp() })) {
                    Image(
                        bitmap = b.asImageBitmap(),
                        contentDescription = photo.fileName,
                        contentScale = ContentScale.FillBounds,
                        modifier = Modifier.fillMaxSize(),
                    )
                    CropFrame(
                        crop = crop,
                        width = w,
                        height = h,
                        ratio = ratio,
                        frameW = fw,
                        frameH = fh,
                        onChange = { crop = it },
                    )
                }
            }
        }
        Surface(color = DarkroomColours.GraphiteSurface) {
            Column(
                Modifier.fillMaxWidth().navigationBarsPadding().padding(horizontal = 8.dp, vertical = 6.dp),
                verticalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    IconButton(onClick = { turnBy(3) }) {
                        Icon(Icons.Default.RotateLeft, contentDescription = "Rotate left", tint = DarkroomColours.PaperWhite)
                    }
                    IconButton(onClick = { turnBy(1) }) {
                        Icon(Icons.Default.RotateRight, contentDescription = "Rotate right", tint = DarkroomColours.PaperWhite)
                    }
                    IconButton(onClick = {
                        turn = turn.then(Orientation(mirrored = true))
                        crop = CropMath.mirror(crop)
                    }) {
                        Icon(Icons.Default.Flip, contentDescription = "Flip", tint = DarkroomColours.PaperWhite)
                    }
                    Row(Modifier.weight(1f), horizontalArrangement = Arrangement.End) {
                        val canTurnAspect = aspect != CropAspect.FREE && aspect != CropAspect.SQUARE
                        ChoiceChip("Sideways", !portrait) {
                            portrait = false
                            if (canTurnAspect) crop = CropMath.withAspect(crop, aspect.ratio(fw, fh, false), fw, fh)
                        }
                        ChoiceChip("Upright", portrait) {
                            portrait = true
                            if (canTurnAspect) crop = CropMath.withAspect(crop, aspect.ratio(fw, fh, true), fw, fh)
                        }
                    }
                }
                Row(
                    Modifier.horizontalScroll(rememberScrollState()),
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    CropAspect.entries.forEach { a ->
                        ChoiceChip(a.label(portrait), aspect == a) {
                            aspect = a
                            crop = CropMath.withAspect(crop, a.ratio(fw, fh, portrait), fw, fh)
                        }
                    }
                }
            }
        }
    }
}

/** [b] with [o] applied (mirror, then clockwise quarter turns). */
private fun transformed(b: Bitmap, o: Orientation): Bitmap {
    if (o == Orientation.UP) return b
    val m = Matrix()
    if (o.mirrored) m.postScale(-1f, 1f)
    m.postRotate(90f * o.quarterTurns)
    return Bitmap.createBitmap(b, 0, 0, b.width, b.height, m, true)
}

@Composable
private fun CropFrame(
    crop: CropRect,
    width: Float,
    height: Float,
    ratio: Double?,
    frameW: Double,
    frameH: Double,
    onChange: (CropRect) -> Unit,
) {
    val density = LocalDensity.current
    val grab = with(density) { 24.dp.toPx() }
    val current by rememberUpdatedState(crop)
    val currentRatio by rememberUpdatedState(ratio)
    var handle by remember { mutableStateOf<CropHandle?>(null) }
    var start by remember { mutableStateOf(crop) }
    var moved by remember { mutableStateOf(Offset.Zero) }

    Canvas(
        Modifier.fillMaxSize().pointerInput(width, height) {
            detectDragGestures(
                onDragStart = { p ->
                    handle = CropMath.handle(
                        current, p.x / width.toDouble(), p.y / height.toDouble(),
                        grab / width.toDouble(), grab / height.toDouble(),
                    )
                    start = current
                    moved = Offset.Zero
                },
                onDragEnd = { handle = null },
                onDragCancel = { handle = null },
                onDrag = { change, d ->
                    val h = handle ?: return@detectDragGestures
                    change.consume()
                    moved += d
                    onChange(
                        CropMath.drag(
                            start, h, moved.x / width.toDouble(), moved.y / height.toDouble(),
                            currentRatio, frameW, frameH,
                        ),
                    )
                },
            )
        },
    ) {
        val l = (crop.left * width).toFloat()
        val t = (crop.top * height).toFloat()
        val r = (crop.right * width).toFloat()
        val bt = (crop.bottom * height).toFloat()
        // Dim what's cut away.
        val shade = Path().apply {
            fillType = PathFillType.EvenOdd
            addRect(androidx.compose.ui.geometry.Rect(0f, 0f, size.width, size.height))
            addRect(androidx.compose.ui.geometry.Rect(l, t, r, bt))
        }
        drawPath(shade, Color.Black.copy(alpha = 0.6f))
        val line = DarkroomColours.PaperWhite
        drawRect(line, Offset(l, t), Size(r - l, bt - t), style = Stroke(1.5.dp.toPx()))
        // Thirds while dragging.
        if (handle != null) {
            for (i in 1..2) {
                val x = l + (r - l) * i / 3
                val y = t + (bt - t) * i / 3
                drawLine(line.copy(alpha = 0.5f), Offset(x, t), Offset(x, bt), 1f)
                drawLine(line.copy(alpha = 0.5f), Offset(l, y), Offset(r, y), 1f)
            }
        }
        val k = 18.dp.toPx()
        val sw = 3.dp.toPx()
        val amber = DarkroomColours.SafelightAmber
        for ((cx, cy, dx, dy) in listOf(
            Quad(l, t, 1f, 1f), Quad(r, t, -1f, 1f), Quad(l, bt, 1f, -1f), Quad(r, bt, -1f, -1f),
        )) {
            drawLine(amber, Offset(cx, cy), Offset(cx + dx * k, cy), sw)
            drawLine(amber, Offset(cx, cy), Offset(cx, cy + dy * k), sw)
        }
    }
}

private data class Quad(val a: Float, val b: Float, val c: Float, val d: Float)

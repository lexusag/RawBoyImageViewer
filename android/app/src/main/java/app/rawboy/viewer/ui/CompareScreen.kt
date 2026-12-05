package app.rawboy.viewer.ui

import android.graphics.Bitmap
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.calculatePan
import androidx.compose.foundation.gestures.calculateZoom
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.rawboy.viewer.core.Flag
import app.rawboy.viewer.data.PhotoWithCull
import app.rawboy.viewer.imaging.ImageRepository
import app.rawboy.viewer.sources.PhotoSource

/**
 * 2-4 photos side by side, as the Mac's Compare: pinch and pan move every pane together (zoom shared as a scale and
 * a centre in fractions, so each pane shows the same spot). Tap a pane to choose it; the rating bar rates the chosen
 * one. With two panes, choosing one brings the next photo of [pool] into the other pane, so a run of near-duplicates
 * can be whittled down to a winner.
 */
@Composable
fun CompareScreen(
    ids: List<Long>,
    pool: List<PhotoWithCull>,
    photoSource: PhotoSource,
    images: ImageRepository,
    onSetIds: (List<Long>) -> Unit,
    onRate: (Long, Int) -> Unit,
    onFlag: (Long, Flag?) -> Unit,
    onClose: () -> Unit,
) {
    BackHandler(onBack = onClose)
    val byId = remember(pool) { pool.associateBy { it.id } }
    val panes = ids.mapNotNull { byId[it] }
    var chosen by remember { mutableStateOf<Long?>(null) }
    var scale by remember { mutableFloatStateOf(1f) }
    var centre by remember { mutableStateOf(Offset(0.5f, 0.5f)) }
    var note by remember { mutableStateOf<String?>(null) }

    fun choose(id: Long) {
        chosen = id
        if (panes.size != 2) return
        // The other pane takes the next photo after the furthest one shown so far.
        val order = pool.filter { !it.fileName.isVideoName() }
        val furthest = panes.maxOf { p -> order.indexOfFirst { it.id == p.id } }
        val next = order.drop(furthest + 1).firstOrNull()
        if (next == null) {
            note = "No more photos after these"
            return
        }
        note = null
        onSetIds(ids.map { if (it == id) it else next.id })
    }

    Column(Modifier.fillMaxSize().background(DarkroomColours.InkBlack)) {
        Surface(color = DarkroomColours.GraphiteSurface) {
            Row(
                Modifier.fillMaxWidth().statusBarsPadding().padding(horizontal = 4.dp, vertical = 2.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                IconButton(onClick = onClose) {
                    Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Close Compare", tint = DarkroomColours.PaperWhite)
                }
                Column(Modifier.weight(1f)) {
                    Text("Compare", color = DarkroomColours.PaperWhite, fontSize = 14.sp)
                    Text(
                        note ?: if (panes.size == 2) "Tap the better photo: the next one takes the other's place" else "Tap a photo to rate it",
                        color = DarkroomColours.AshMuted,
                        fontSize = 11.sp,
                        maxLines = 1,
                    )
                }
            }
        }
        BoxWithConstraints(Modifier.weight(1f).fillMaxWidth()) {
            val wide = maxWidth > maxHeight
            val rows: List<List<PhotoWithCull>> = when {
                panes.size <= 2 && wide -> listOf(panes)
                panes.size <= 2 -> panes.map { listOf(it) }
                else -> panes.chunked(2)
            }
            Column(Modifier.fillMaxSize()) {
                rows.forEach { row ->
                    Row(Modifier.weight(1f).fillMaxWidth()) {
                        row.forEach { p ->
                            ComparePane(
                                photo = p,
                                photoSource = photoSource,
                                images = images,
                                selected = p.id == chosen,
                                scale = scale,
                                centre = centre,
                                onZoom = { s, c ->
                                    scale = s
                                    centre = c
                                },
                                onTap = { choose(p.id) },
                                modifier = Modifier.weight(1f).fillMaxSize(),
                            )
                        }
                    }
                }
            }
        }
        val rated = chosen?.let { byId[it] } ?: panes.firstOrNull()
        if (rated != null) {
            ViewerRatingBar(
                photo = rated,
                onRate = { onRate(rated.id, it) },
                onPick = { onFlag(rated.id, Flag.PICK) },
                onReject = { onFlag(rated.id, Flag.REJECT) },
            )
        }
    }
}

private fun String.isVideoName(): Boolean =
    app.rawboy.viewer.core.PhotoFileType.of(this) == app.rawboy.viewer.core.PhotoFileType.VIDEO

@Composable
private fun ComparePane(
    photo: PhotoWithCull,
    photoSource: PhotoSource,
    images: ImageRepository,
    selected: Boolean,
    scale: Float,
    centre: Offset,
    onZoom: (Float, Offset) -> Unit,
    onTap: () -> Unit,
    modifier: Modifier,
) {
    val preview by produceState<Bitmap?>(null, photo.id, photo.editKey) {
        value = images.peekThumbnail(photoSource, photo)
        images.loadViewerBitmap(photoSource, photo)?.let { value = it }
    }
    val full by produceState<Bitmap?>(null, photo.id, photo.editKey, scale > 1.35f) {
        if (scale > 1.35f) value = images.loadFullResBitmap(photoSource, photo)
    }
    val bmp = full ?: preview
    var size by remember { mutableStateOf(androidx.compose.ui.unit.IntSize.Zero) }
    val currentScale by androidx.compose.runtime.rememberUpdatedState(scale)
    val currentCentre by androidx.compose.runtime.rememberUpdatedState(centre)

    Box(
        modifier
            .padding(2.dp)
            .border(2.dp, if (selected) DarkroomColours.SafelightAmber else DarkroomColours.Hairline, RoundedCornerShape(2.dp))
            .clipToBounds()
            .onSizeChanged { size = it }
            .pointerInput(photo.id) { detectTapGestures(onTap = { onTap() }, onDoubleTap = { onZoom(if (currentScale > 1.05f) 1f else 2.5f, Offset(0.5f, 0.5f)) }) }
            .pointerInput(photo.id) {
                awaitEachGesture {
                    awaitFirstDown(requireUnconsumed = false)
                    do {
                        val event = awaitPointerEvent()
                        val pressed = event.changes.count { it.pressed }
                        if (pressed >= 2 || currentScale > 1.02f) {
                            val zoom = event.calculateZoom()
                            val pan = event.calculatePan()
                            if (zoom != 1f || pan != Offset.Zero) {
                                val s = (currentScale * zoom).coerceIn(1f, 8f)
                                // The centre moves against the pan, in fractions of the pane at this scale.
                                val w = size.width.coerceAtLeast(1) * s
                                val h = size.height.coerceAtLeast(1) * s
                                val half = 0.5f / s
                                val c = Offset(
                                    (currentCentre.x - pan.x / w).coerceIn(half, 1 - half),
                                    (currentCentre.y - pan.y / h).coerceIn(half, 1 - half),
                                )
                                onZoom(s, if (s <= 1.02f) Offset(0.5f, 0.5f) else c)
                                event.changes.forEach { it.consume() }
                            }
                        }
                    } while (event.changes.any { it.pressed })
                }
            },
        contentAlignment = Alignment.Center,
    ) {
        if (bmp != null) {
            Image(
                bitmap = bmp.asImageBitmap(),
                contentDescription = photo.fileName,
                contentScale = ContentScale.Fit,
                modifier = Modifier.fillMaxSize().graphicsLayer(
                    scaleX = scale,
                    scaleY = scale,
                    translationX = (0.5f - centre.x) * size.width * scale,
                    translationY = (0.5f - centre.y) * size.height * scale,
                ),
            )
        } else {
            CircularProgressIndicator(color = DarkroomColours.SafelightAmber)
        }
        Text(
            photo.fileName,
            color = DarkroomColours.PaperWhite,
            fontSize = 11.sp,
            maxLines = 1,
            modifier = Modifier.align(Alignment.BottomStart)
                .background(DarkroomColours.InkBlack.copy(alpha = 0.6f))
                .padding(horizontal = 6.dp, vertical = 2.dp),
        )
    }
}

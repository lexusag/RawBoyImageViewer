package app.rawboy.viewer.ui

import android.graphics.Bitmap
import android.text.format.Formatter
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.FilterQuality
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.rawboy.viewer.core.CollageCanvas
import app.rawboy.viewer.core.CollageHandle
import app.rawboy.viewer.core.CollageHit
import app.rawboy.viewer.core.CollageItem
import app.rawboy.viewer.core.CollageLayout
import app.rawboy.viewer.core.DesignTokens
import app.rawboy.viewer.core.Point2D
import app.rawboy.viewer.core.Rect2D
import app.rawboy.viewer.core.Size2D
import app.rawboy.viewer.data.PhotoWithCull
import app.rawboy.viewer.imaging.CollageRenderer
import app.rawboy.viewer.imaging.ImageRepository
import app.rawboy.viewer.sources.PhotoSource
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.sqrt

/** Most photos a collage takes (as on the Mac). */
const val COLLAGE_MAX_PHOTOS = 12

/** Long side of the pictures the editor draws (the saved collage reads them again at the size it needs). */
private const val PREVIEW_PX = 1400

/** The estimate renders at most this many pixels and scales the byte count up (a full 8000 px canvas is 256 MB). */
private const val ESTIMATE_MAX_PIXELS = 12_000_000.0

private val SWATCHES: List<Pair<String, Int>> = listOf(
    "White" to 0xFFFFFF,
    "Paper" to (DesignTokens.Colour.paperWhite and 0xFFFFFF).toInt(),
    "Grey" to 0x808080,
    "Ink" to (DesignTokens.Colour.inkBlack and 0xFFFFFF).toInt(),
    "Black" to 0x000000,
    "Amber" to (DesignTokens.Colour.safelightAmber and 0xFFFFFF).toInt(),
)

private fun rgb(hex: Int) = Color(0xFF000000.toInt() or hex)

/** What one finger does after it lands on the collage. */
private class CollageDrag(
    val id: String,
    val handle: CollageHandle?,
    val start: Rect2D,
    val pans: Boolean,
    val startFocus: Point2D,
)

/**
 * Makes a collage of the selected photos, as the Mac app's collage sheet: tiled to start with, then drag a photo to
 * move it, select it and drag its handles to resize it (edges snap to the canvas and the other photos), or switch to
 * Picture to slide the photo inside its frame. Output size, gap, frame colour and JPEG quality (with the file size it
 * comes to); Save writes an sRGB JPEG into `_collages` (see [PhotoSource.saveCollage]).
 */
@Composable
fun CollageScreen(
    photos: List<PhotoWithCull>,
    photoSource: PhotoSource,
    images: ImageRepository,
    onSave: suspend (ByteArray) -> String?,
    onClose: () -> Unit,
) {
    BackHandler(onBack = onClose)
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val focus = LocalFocusManager.current
    val byId = remember(photos) { photos.associateBy { it.docId } }

    val previews = remember { mutableStateMapOf<String, Bitmap>() }
    val aspects = remember { HashMap<String, Double>() }
    var layout by remember { mutableStateOf(CollageLayout(CollageCanvas.PRESETS[0].second)) }
    var selected by remember { mutableStateOf<String?>(null) }
    var loading by remember { mutableStateOf(true) }
    var quality by remember { mutableStateOf(92) }
    var estimate by remember { mutableStateOf<Long?>(null) }
    var saving by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var picture by remember { mutableStateOf(false) }

    fun arrange() {
        val present = photos.map { it.docId }.filter { previews[it] != null }
        layout = CollageLayout.arranged(present, present.map { aspects[it] ?: 1.0 }, layout.canvas, layout.gap)
            .copy(background = layout.background)
        selected = null
    }

    LaunchedEffect(photos) {
        for (p in photos) {
            val bmp = images.loadViewerBitmap(photoSource, p, PREVIEW_PX) ?: continue
            if (bmp.height <= 0) continue
            previews[p.docId] = bmp
            aspects[p.docId] = bmp.width.toDouble() / bmp.height
        }
        arrange()
        loading = false
    }

    // The JPEG's size, worked out off the main thread a moment after the last change.
    LaunchedEffect(layout, quality, loading) {
        if (loading || layout.items.isEmpty()) {
            estimate = null
            return@LaunchedEffect
        }
        delay(300)
        val snapshot = layout
        val pics = previews.toMap()
        estimate = withContext(Dispatchers.Default) {
            runCatching {
                val pixels = snapshot.canvas.width.toDouble() * snapshot.canvas.height
                val scale = min(1.0, sqrt(ESTIMATE_MAX_PIXELS / pixels))
                val bmp = CollageRenderer.render(snapshot, scale) { item, _ -> pics[item.id] }
                val bytes = CollageRenderer.jpegSize(bmp, quality)
                bmp.recycle()
                (bytes / (scale * scale)).toLong()
            }.getOrNull()
        }
    }

    fun save() {
        if (saving || layout.items.isEmpty()) return
        saving = true
        error = null
        val snapshot = layout
        val q = quality
        val pics = previews.toMap()
        scope.launch {
            val jpeg = withContext(Dispatchers.Default) {
                runCatching {
                    val bmp = CollageRenderer.render(snapshot) { item, longSide ->
                        val photo = byId[item.id] ?: return@render null
                        // The editor's picture when it is big enough, else read again at the size it is drawn.
                        pics[item.id]?.takeIf { maxOf(it.width, it.height) >= longSide }
                            ?: images.loadViewerBitmap(photoSource, photo, longSide.coerceAtMost(6000))
                            ?: pics[item.id]
                    }
                    CollageRenderer.jpeg(bmp, q).also { bmp.recycle() }
                }.getOrElse { e ->
                    if (e is OutOfMemoryError) null else throw e
                }
            }
            if (jpeg == null) {
                error = "Too large for this device's memory: choose a smaller size"
                saving = false
                return@launch
            }
            val saved = onSave(jpeg)
            saving = false
            if (saved == null) error = "Could not save the collage" else onClose()
        }
    }

    Surface(modifier = Modifier.fillMaxSize(), color = DarkroomColours.GraphiteSurface) {
        Column(modifier = Modifier.fillMaxSize().statusBarsPadding().navigationBarsPadding()) {
            Row(
                modifier = Modifier.fillMaxWidth().padding(horizontal = 4.dp, vertical = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                IconButton(onClick = onClose) {
                    Icon(Icons.Default.Close, contentDescription = "Cancel", tint = DarkroomColours.PaperWhite)
                }
                Text(
                    "Collage of ${layout.items.size} photos",
                    modifier = Modifier.weight(1f),
                    color = DarkroomColours.PaperWhite,
                    fontSize = 17.sp,
                    fontWeight = FontWeight.SemiBold,
                )
                Button(
                    onClick = ::save,
                    enabled = !loading && !saving && layout.items.isNotEmpty(),
                    colors = ButtonDefaults.buttonColors(
                        containerColor = DarkroomColours.SafelightAmber,
                        contentColor = DarkroomColours.AmberInk,
                    ),
                    modifier = Modifier.padding(end = 8.dp),
                ) { Text(if (saving) "Saving…" else "Save JPEG") }
            }
            error?.let {
                Text(
                    it,
                    color = DarkroomColours.WarningRed,
                    fontSize = 13.sp,
                    modifier = Modifier.padding(horizontal = 16.dp, vertical = 2.dp),
                )
            }

            BoxWithConstraints(modifier = Modifier.fillMaxSize()) {
                val wide = maxWidth > maxHeight
                val controlsMax = maxHeight * 0.45f
                val canvasArea: @Composable (Modifier) -> Unit = { m ->
                    CollageCanvasView(
                        layout = layout,
                        previews = previews,
                        selected = selected,
                        loading = loading,
                        picture = picture,
                        onLayout = { layout = it },
                        onSelect = { selected = it },
                        modifier = m,
                    )
                }
                val controls: @Composable (Modifier) -> Unit = { m ->
                    CollageControls(
                        layout = layout,
                        selectedId = selected,
                        selectedName = selected?.let { byId[it]?.fileName ?: it },
                        picture = picture,
                        quality = quality,
                        estimate = estimate?.let { Formatter.formatShortFileSize(context, it) },
                        onLayout = { layout = it },
                        onPicture = { picture = it },
                        onQuality = { quality = it },
                        onTileAgain = ::arrange,
                        onCentre = { id -> layout = layout.with(id, focus = CollageItem.CENTRED) },
                        onRemove = { id ->
                            layout = layout.removed(id)
                            if (selected == id) selected = null
                        },
                        onDone = { focus.clearFocus() },
                        modifier = m,
                    )
                }
                if (wide) {
                    Row(Modifier.fillMaxSize()) {
                        canvasArea(Modifier.weight(1f).fillMaxHeight())
                        controls(Modifier.width(300.dp).fillMaxHeight())
                    }
                } else {
                    Column(Modifier.fillMaxSize()) {
                        canvasArea(Modifier.fillMaxWidth().weight(1f))
                        controls(Modifier.fillMaxWidth().heightIn(max = controlsMax))
                    }
                }
            }
        }
    }
}

@Composable
private fun CollageCanvasView(
    layout: CollageLayout,
    previews: Map<String, Bitmap>,
    selected: String?,
    loading: Boolean,
    picture: Boolean,
    onLayout: (CollageLayout) -> Unit,
    onSelect: (String?) -> Unit,
    modifier: Modifier,
) {
    val current by rememberUpdatedState(layout)
    val currentSelected by rememberUpdatedState(selected)
    val currentPicture by rememberUpdatedState(picture)
    val currentLoading by rememberUpdatedState(loading)
    val currentPreviews by rememberUpdatedState(previews)
    val bitmaps = remember(previews.keys.toSet()) {
        previews.mapValues { (_, b) -> b.asImageBitmap() }
    }
    val handleTouch = with(LocalDensity.current) { 22.dp.toPx() }
    val handleDot = with(LocalDensity.current) { 6.dp.toPx() }
    val outline = with(LocalDensity.current) { 2.dp.toPx() }

    BoxWithConstraints(
        modifier = modifier.background(DarkroomColours.InkBlack).padding(12.dp),
        contentAlignment = Alignment.Center,
    ) {
        val density = LocalDensity.current
        val boxW = with(density) { maxWidth.toPx() }
        val boxH = with(density) { maxHeight.toPx() }
        val scale = min(boxW / layout.canvas.width, boxH / layout.canvas.height).toDouble()
        val currentScale by rememberUpdatedState(scale)
        val w = with(density) { (layout.canvas.width * scale).toFloat().toDp() }
        val h = with(density) { (layout.canvas.height * scale).toFloat().toDp() }

        Canvas(
            modifier = Modifier
                .size(w, h)
                .pointerInput(Unit) {
                    awaitEachGesture {
                        val down = awaitFirstDown(requireUnconsumed = false)
                        if (currentLoading) return@awaitEachGesture
                        val s = currentScale
                        val start = Point2D(down.position.x / s, down.position.y / s)
                        var l = current
                        val drag: CollageDrag? = when (val hit = l.hit(start, currentSelected, handleTouch / s)) {
                            is CollageHit.Handle -> l.item(hit.id)?.let {
                                CollageDrag(hit.id, hit.handle, it.frame, false, it.focus)
                            }
                            is CollageHit.Body -> {
                                onSelect(hit.id)
                                l = l.broughtToFront(hit.id)
                                onLayout(l)
                                l.item(hit.id)?.let { CollageDrag(hit.id, null, it.frame, currentPicture, it.focus) }
                            }
                            null -> {
                                onSelect(null)
                                null
                            }
                        }
                        if (drag == null) return@awaitEachGesture
                        down.consume()
                        while (true) {
                            val event = awaitPointerEvent()
                            val change = event.changes.firstOrNull { it.id == down.id } ?: break
                            if (!change.pressed) break
                            val dx = (change.position.x - down.position.x) / s
                            val dy = (change.position.y - down.position.y) / s
                            change.consume()
                            // Nothing else changes the layout during a drag, so it carries on from its own copy
                            // (the composed one may still be a frame behind).
                            if (drag.pans) {
                                val bmp = currentPreviews[drag.id] ?: continue
                                val f = CollageLayout.panned(
                                    drag.startFocus,
                                    Size2D(bmp.width.toDouble(), bmp.height.toDouble()),
                                    l.drawnFrame(drag.start), dx, dy,
                                )
                                l = l.with(drag.id, focus = f)
                            } else {
                                val frame = drag.handle?.let { l.resized(drag.start, it, dx, dy, drag.id) }
                                    ?: l.moved(drag.start, dx, dy, drag.id)
                                l = l.with(drag.id, frame = frame)
                            }
                            onLayout(l)
                        }
                    }
                },
        ) {
            val s = scale.toFloat()
            drawRect(rgb(layout.background), size = size)
            for (item in layout.items) {
                val img: ImageBitmap = bitmaps[item.id] ?: continue
                val frame = layout.drawnFrame(item.frame)
                val cover = CollageLayout.coverRect(Size2D(img.width.toDouble(), img.height.toDouble()), frame, item.focus)
                clipRect(
                    (frame.x * s).toFloat(), (frame.y * s).toFloat(),
                    (frame.maxX * s).toFloat(), (frame.maxY * s).toFloat(),
                ) {
                    drawImage(
                        img,
                        dstOffset = IntOffset((cover.x * s).roundToInt(), (cover.y * s).roundToInt()),
                        dstSize = IntSize((cover.width * s).roundToInt(), (cover.height * s).roundToInt()),
                        filterQuality = FilterQuality.High,
                    )
                }
            }
            val sel = selected?.let { layout.item(it) }
            if (sel != null) {
                val f = sel.frame
                drawRect(
                    DarkroomColours.SafelightAmber,
                    topLeft = Offset((f.x * s).toFloat(), (f.y * s).toFloat()),
                    size = Size((f.width * s).toFloat(), (f.height * s).toFloat()),
                    style = Stroke(outline),
                )
                if (!picture) {
                    for (handle in CollageHandle.entries) {
                        val p = handle.point(f)
                        val c = Offset((p.x * s).toFloat(), (p.y * s).toFloat())
                        drawCircle(DarkroomColours.SafelightAmber, radius = handleDot, center = c)
                        drawCircle(DarkroomColours.AmberInk, radius = handleDot, center = c, style = Stroke(1.5f))
                    }
                }
            }
        }
        if (loading) Text("Loading…", color = DarkroomColours.AshMuted, fontSize = 14.sp)
    }
}

@OptIn(androidx.compose.foundation.layout.ExperimentalLayoutApi::class)
@Composable
private fun CollageControls(
    layout: CollageLayout,
    selectedId: String?,
    selectedName: String?,
    picture: Boolean,
    quality: Int,
    estimate: String?,
    onLayout: (CollageLayout) -> Unit,
    onPicture: (Boolean) -> Unit,
    onQuality: (Int) -> Unit,
    onTileAgain: () -> Unit,
    onCentre: (String) -> Unit,
    onRemove: (String) -> Unit,
    onDone: () -> Unit,
    modifier: Modifier,
) {
    val sliderColours = SliderDefaults.colors(
        thumbColor = DarkroomColours.SafelightAmber,
        activeTrackColor = DarkroomColours.SafelightAmber,
        inactiveTrackColor = DarkroomColours.Hairline,
    )
    Column(
        modifier = modifier.verticalScroll(rememberScrollState()).padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        Group("Size") {
            var menu by remember { mutableStateOf(false) }
            Box {
                OutlinedButton(onClick = { menu = true }) {
                    Text(layout.canvas.presetName ?: "Custom", color = DarkroomColours.PaperWhite)
                }
                DropdownMenu(expanded = menu, onDismissRequest = { menu = false }) {
                    for ((name, canvas) in CollageCanvas.PRESETS) {
                        DropdownMenuItem(
                            text = { Text("$name  ·  ${canvas.width} × ${canvas.height}") },
                            onClick = {
                                menu = false
                                onLayout(layout.retargeted(canvas))
                            },
                        )
                    }
                }
            }
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                SideField(layout.canvas.width, "Width", Modifier.weight(1f), onDone) {
                    onLayout(layout.retargeted(CollageCanvas(it, layout.canvas.height)))
                }
                Text("×", color = DarkroomColours.AshMuted)
                SideField(layout.canvas.height, "Height", Modifier.weight(1f), onDone) {
                    onLayout(layout.retargeted(CollageCanvas(layout.canvas.width, it)))
                }
                Text("px", color = DarkroomColours.AshMuted, fontSize = 12.sp)
            }
        }
        Group("Frame colour") {
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                for ((_, hex) in SWATCHES) {
                    val on = layout.background == hex
                    Box(
                        modifier = Modifier
                            .size(30.dp)
                            .background(rgb(hex), CircleShape)
                            .border(
                                if (on) 2.dp else 1.dp,
                                if (on) DarkroomColours.SafelightAmber else DarkroomColours.Hairline,
                                CircleShape,
                            )
                            .clickable { onLayout(layout.copy(background = hex)) },
                    )
                }
            }
            HexField(layout.background, onDone) { onLayout(layout.copy(background = it)) }
        }
        Group("Gap  ·  ${layout.gap.roundToInt()} px") {
            Slider(
                value = layout.gap.toFloat(),
                onValueChange = { onLayout(layout.copy(gap = ((it / 2).roundToInt() * 2).toDouble())) },
                valueRange = 0f..120f,
                colors = sliderColours,
            )
        }
        Group(if (estimate != null) "JPEG quality  ·  $quality  ·  ~$estimate" else "JPEG quality  ·  $quality") {
            Slider(
                value = quality.toFloat(),
                onValueChange = { onQuality(it.roundToInt()) },
                valueRange = 50f..100f,
                colors = sliderColours,
            )
        }
        Group("Photos") {
            OutlinedButton(onClick = onTileAgain) { Text("Tile again", color = DarkroomColours.PaperWhite) }
            if (selectedName != null) {
                Text(
                    selectedName,
                    color = DarkroomColours.AshMuted,
                    fontSize = 12.sp,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    for ((label, on) in listOf("Frame" to !picture, "Picture" to picture)) {
                        FilterChip(
                            selected = on,
                            onClick = { onPicture(label == "Picture") },
                            label = { Text(label) },
                            colors = FilterChipDefaults.filterChipColors(
                                selectedContainerColor = DarkroomColours.SafelightAmber,
                                selectedLabelColor = DarkroomColours.AmberInk,
                                containerColor = DarkroomColours.GraphiteRaised,
                                labelColor = DarkroomColours.PaperWhite,
                            ),
                        )
                    }
                }
            }
            Text(
                if (selectedName == null) {
                    "Tap a photo to select it, drag it to move it. Drag a selected photo's handles to resize it. " +
                        "Edges snap to the canvas and to other photos."
                } else if (picture) {
                    "Drag to move the picture inside its frame."
                } else {
                    "Drag to move the photo, or its handles to resize it. Picture slides the photo inside its frame."
                },
                color = DarkroomColours.AshMuted,
                fontSize = 12.sp,
            )
        }
        if (selectedId != null) {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedButton(onClick = { onCentre(selectedId) }) {
                    Text("Centre picture", color = DarkroomColours.PaperWhite)
                }
                OutlinedButton(onClick = { onRemove(selectedId) }) {
                    Text("Remove", color = DarkroomColours.WarningRed)
                }
            }
        }
    }
}

@Composable
private fun Group(title: String, content: @Composable () -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(title.uppercase(), color = DarkroomColours.AshMuted, fontSize = 11.sp, fontWeight = FontWeight.Medium)
        content()
    }
}

/** A side in pixels, applied on Done (applying each keystroke would clamp "1" to 200 while typing). */
@Composable
private fun SideField(value: Int, label: String, modifier: Modifier, onDone: () -> Unit, onValue: (Int) -> Unit) {
    var text by remember(value) { mutableStateOf(value.toString()) }
    OutlinedTextField(
        value = text,
        onValueChange = { t -> text = t.filter(Char::isDigit).take(4) },
        label = { Text(label, fontSize = 11.sp) },
        singleLine = true,
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number, imeAction = ImeAction.Done),
        keyboardActions = KeyboardActions(onDone = {
            text.toIntOrNull()?.let(onValue) ?: run { text = value.toString() }
            onDone()
        }),
        modifier = modifier,
    )
}

/** Any frame colour as #RRGGBB, applied on Done. */
@Composable
private fun HexField(value: Int, onDone: () -> Unit, onValue: (Int) -> Unit) {
    fun hex(v: Int) = "#%06X".format(v and 0xFFFFFF)
    var text by remember(value) { mutableStateOf(hex(value)) }
    OutlinedTextField(
        value = text,
        onValueChange = { t -> text = "#" + t.uppercase().filter { it in "0123456789ABCDEF" }.take(6) },
        label = { Text("Any colour", fontSize = 11.sp) },
        singleLine = true,
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Ascii, imeAction = ImeAction.Done),
        keyboardActions = KeyboardActions(onDone = {
            val digits = text.drop(1)
            if (digits.length == 6) onValue(digits.toInt(16)) else text = hex(value)
            onDone()
        }),
        modifier = Modifier.width(160.dp),
    )
}

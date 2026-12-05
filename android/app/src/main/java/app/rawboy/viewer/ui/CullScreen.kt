package app.rawboy.viewer.ui

import android.graphics.Bitmap
import android.os.Build
import android.os.SystemClock
import android.util.Log
import android.view.HapticFeedbackConstants
import android.view.View
import androidx.activity.compose.BackHandler
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.AnimationVector2D
import androidx.compose.animation.core.FastOutLinearInEasing
import androidx.compose.animation.core.LinearOutSlowInEasing
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.VectorConverter
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.focusable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.calculateCentroid
import androidx.compose.foundation.gestures.calculatePan
import androidx.compose.foundation.gestures.calculateZoom
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.displayCutoutPadding
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.Undo
import androidx.compose.material.icons.filled.ArrowUpward
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Flag
import androidx.compose.material.icons.filled.Star
import androidx.compose.material.icons.filled.StarBorder
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.isCtrlPressed
import androidx.compose.ui.input.key.isMetaPressed
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.positionChange
import androidx.compose.ui.input.pointer.util.VelocityTracker
import androidx.compose.ui.input.pointer.util.addPointerInputChange
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.rawboy.viewer.core.CullDecision
import app.rawboy.viewer.core.CullDuel
import app.rawboy.viewer.core.CullMark
import app.rawboy.viewer.core.CullGesture
import app.rawboy.viewer.core.CullScope
import app.rawboy.viewer.core.CullSwipe
import app.rawboy.viewer.core.Flag
import app.rawboy.viewer.data.PhotoWithCull
import app.rawboy.viewer.imaging.DecodePriority
import app.rawboy.viewer.imaging.ImageRepository
import app.rawboy.viewer.sources.PhotoSource
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.launch

/** Fast culling: one photo at a time; swipe right = pick, left = reject, up = skip, down = undo. */
@Composable
fun CullScreen(
    cull: CullUiState,
    photos: List<PhotoWithCull>,
    photoSource: PhotoSource,
    images: ImageRepository,
    rejectsInFolder: Int,
    unsyncedXmpCount: Int,
    binEnabled: Boolean,
    requests: Flow<CullDecision>,
    onDecide: (CullDecision, Int) -> Unit,
    onDecideRun: (List<CullMark>) -> Unit,
    onUndo: () -> Unit,
    onRestart: () -> Unit,
    onClose: () -> Unit,
    onMoveRejectsToBin: () -> Unit,
    onWriteXmp: () -> Unit,
    onStart: (CullScope) -> Unit,
) {
    BackHandler(onBack = onClose)
    val byId = remember(photos) { photos.associateBy { it.id } }
    val current = cull.currentId?.let { byId[it] }
    val next = cull.nextId?.let { byId[it] }
    val view = LocalView.current
    val scope = rememberCoroutineScope()

    var areaSize by remember { mutableStateOf(IntSize.Zero) }
    val drag = remember { Animatable(Offset.Zero, Offset.VectorConverter) }
    var zoom by remember { mutableFloatStateOf(1f) }
    var pan by remember { mutableStateOf(Offset.Zero) }

    // The photo just decided flies off on top while the next one is already live underneath.
    var departing by remember { mutableStateOf<Departing?>(null) }
    // Press and hold: 1:1-ish at the finger while held.
    var peeking by remember { mutableStateOf(false) }
    // "This or that" over a burst (or the current photo and the next); [duelTurn] redraws it after each choice.
    var duel by remember { mutableStateOf<CullDuel?>(null) }
    var duelTurn by remember { mutableIntStateOf(0) }
    // Full: the photo on screen at full resolution (up to 4096 px), not the screen-sized picture. Stays on for the
    // next photos until switched off; zooming in loads it anyway.
    var fullQuality by remember { mutableStateOf(false) }

    LaunchedEffect(cull.currentId) {
        zoom = 1f
        pan = Offset.Zero
        peeking = false
    }
    // An undone photo drops back in from above.
    LaunchedEffect(cull.undoCount) {
        if (cull.undoCount == 0) return@LaunchedEffect
        departing = null
        drag.snapTo(Offset(0f, -areaSize.height * 0.25f))
        drag.animateTo(Offset.Zero, tween(160, easing = LinearOutSlowInEasing))
    }

    val currentPhoto by rememberUpdatedState(current)
    val currentCull by rememberUpdatedState(cull)

    fun commit(decision: CullDecision, stars: Int = 0) {
        val photo = currentPhoto ?: return
        if (currentCull.isFinished || duel != null) return
        haptic(view, decision)
        val w = areaSize.width.toFloat().coerceAtLeast(1f)
        val h = areaSize.height.toFloat().coerceAtLeast(1f)
        val from = drag.value
        val target = when (decision) {
            CullDecision.PICK -> Offset(w * 1.4f, from.y + h * 0.05f)
            CullDecision.REJECT -> Offset(-w * 1.4f, from.y + h * 0.05f)
            CullDecision.SKIP, CullDecision.RATE -> Offset(from.x, -h * 1.3f)
        }
        val d = Departing(photo, decision, Animatable(from, Offset.VectorConverter), target)
        departing = d
        scope.launch {
            drag.snapTo(Offset.Zero)
        }
        onDecide(decision, stars)
        scope.launch {
            d.offset.animateTo(target, tween(170, easing = FastOutLinearInEasing))
            if (departing === d) departing = null
        }
    }

    fun openDuel(ids: List<Long>?) {
        if (ids == null || ids.size < 2 || currentCull.isFinished) return
        perform(view, HapticFeedbackConstants.VIRTUAL_KEY)
        duel = CullDuel(ids)
        duelTurn = 0
    }

    fun undo() {
        if (!currentCull.canUndo || duel != null) return
        perform(view, HapticFeedbackConstants.VIRTUAL_KEY)
        onUndo()
    }

    val commitNow by rememberUpdatedState { d: CullDecision -> commit(d) }
    LaunchedEffect(requests) {
        requests.collect { commitNow(it) }
    }

    val focusRequester = remember { FocusRequester() }
    LaunchedEffect(Unit) { runCatching { focusRequester.requestFocus() } }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(DarkroomColours.InkBlack)
            .focusRequester(focusRequester)
            .focusable()
            .onPreviewKeyEvent { ev ->
                if (ev.type != KeyEventType.KeyDown) return@onPreviewKeyEvent false
                if (duel != null) {
                    return@onPreviewKeyEvent if (ev.key == Key.Escape) { duel = null; true } else false
                }
                when (ev.key) {
                    Key.Escape -> { onClose(); true }
                    Key.One -> { commit(CullDecision.RATE, 1); true }
                    Key.Two -> { commit(CullDecision.RATE, 2); true }
                    Key.Three -> { commit(CullDecision.RATE, 3); true }
                    Key.Four -> { commit(CullDecision.RATE, 4); true }
                    Key.Five -> { commit(CullDecision.RATE, 5); true }
                    Key.Zero -> { commit(CullDecision.RATE, 0); true }
                    Key.B -> { openDuel(cull.burstAhead); true }
                    Key.C -> { openDuel(listOfNotNull(cull.currentId, cull.nextId)); true }
                    Key.F -> { fullQuality = !fullQuality; true }
                    Key.P -> { commit(CullDecision.PICK); true }
                    Key.X -> { commit(CullDecision.REJECT); true }
                    Key.DirectionRight, Key.DirectionDown, Key.Spacebar -> { commit(CullDecision.SKIP); true }
                    Key.DirectionLeft, Key.DirectionUp, Key.Backspace -> { undo(); true }
                    Key.Z -> if (ev.isCtrlPressed || ev.isMetaPressed) { undo(); true } else false
                    else -> false
                }
            },
    ) {
        CullTopBar(
            cull = cull,
            photo = current,
            fullQuality = fullQuality,
            onToggleFull = { fullQuality = !fullQuality },
            onClose = onClose,
            onUndo = ::undo,
            onRestart = onRestart,
        )

        Box(
            modifier = Modifier
                .weight(1f)
                .fillMaxWidth()
                .onSizeChanged { areaSize = it },
        ) {
            if (cull.isFinished) {
                CullSummary(
                    cull = cull,
                    rejectsInFolder = rejectsInFolder,
                    unsyncedXmpCount = unsyncedXmpCount,
                    binEnabled = binEnabled,
                    onMoveRejectsToBin = onMoveRejectsToBin,
                    onWriteXmp = onWriteXmp,
                    onUndo = ::undo,
                    onStart = onStart,
                    onClose = onClose,
                )
            } else if (duel != null) {
                val d = duel!!
                CullDuelView(
                    duel = d,
                    turn = duelTurn,
                    byId = byId,
                    photoSource = photoSource,
                    images = images,
                    portrait = areaSize.height >= areaSize.width,
                    fullQuality = fullQuality,
                    onChoose = { first ->
                        perform(view, HapticFeedbackConstants.VIRTUAL_KEY)
                        if (first) d.keepChampion() else d.keepChallenger()
                        duelTurn++
                    },
                    onKeepBoth = { d.keepBoth(); duelTurn++ },
                    onStepBack = { d.stepBack(); duelTurn++ },
                    onCancel = { duel = null },
                    onDone = {
                        haptic(view, CullDecision.PICK)
                        duel = null
                        onDecideRun(d.result())
                    },
                )
            } else {
                Box(
                    modifier = Modifier
                        .fillMaxSize()
                        .pointerInput(Unit) {
                            detectTapGestures(
                                onPress = { p ->
                                    // Held still for a moment: look at it closely until the finger lifts (the
                                    // gesture below ends the peek, so dragging meanwhile looks around).
                                    val hold = scope.launch {
                                        kotlinx.coroutines.delay(PEEK_DELAY_MS)
                                        if (zoom <= 1.02f) {
                                            peeking = true
                                            perform(view, HapticFeedbackConstants.LONG_PRESS)
                                            val (z, o) = zoomedAround(p, PEEK_ZOOM, zoom, pan, areaSize)
                                            zoom = z
                                            pan = o
                                        }
                                    }
                                    tryAwaitRelease()
                                    hold.cancel()
                                },
                                onDoubleTap = { p ->
                                    val (z, o) = zoomedAround(p, if (zoom > 1.05f) 1f else 2.5f, zoom, pan, areaSize)
                                    zoom = z
                                    pan = o
                                },
                            )
                        }
                        .pointerInput(Unit) {
                            cullGestures(
                                onEnd = {
                                    if (peeking) {
                                        peeking = false
                                        zoom = 1f
                                        pan = Offset.Zero
                                    }
                                },
                                areaSize = { areaSize },
                                zoom = { zoom },
                                onZoom = { focal, factor, panBy ->
                                    val (z, o) = zoomedAround(focal, zoom * factor, zoom, pan, areaSize, panBy)
                                    zoom = z
                                    pan = o
                                },
                                onDrag = { offset -> scope.launch { drag.snapTo(offset) } },
                                onThreshold = { perform(view, HapticFeedbackConstants.CLOCK_TICK) },
                                onRelease = { gesture ->
                                    when (gesture) {
                                        CullGesture.PICK -> commit(CullDecision.PICK)
                                        CullGesture.REJECT -> commit(CullDecision.REJECT)
                                        CullGesture.SKIP -> commit(CullDecision.SKIP)
                                        CullGesture.UNDO, null -> {
                                            scope.launch {
                                                drag.animateTo(
                                                    Offset.Zero,
                                                    spring(Spring.DampingRatioNoBouncy, Spring.StiffnessMedium),
                                                )
                                            }
                                            if (gesture == CullGesture.UNDO) undo()
                                        }
                                    }
                                },
                            )
                        },
                ) {
                    // Next photo underneath, the current one on top, the decided one flying off above both. One
                    // keyed loop, so a card keeps its loaded picture as it moves from one place to the next.
                    val w = areaSize.width.toFloat().coerceAtLeast(1f)
                    val cards = buildList {
                        if (next != null) add(CardRole.NEXT to next)
                        if (current != null) add(CardRole.CURRENT to current)
                        departing?.let { d -> if (d.photo.id != current?.id && d.photo.id != next?.id) add(CardRole.DEPARTING to d.photo) }
                    }
                    for ((role, photo) in cards) {
                        key(photo.id) {
                            val cardModifier = when (role) {
                                CardRole.NEXT -> Modifier.fillMaxSize()
                                CardRole.CURRENT -> Modifier
                                    .fillMaxSize()
                                    .graphicsLayer {
                                        translationX = drag.value.x + pan.x
                                        translationY = drag.value.y + pan.y
                                        scaleX = zoom
                                        scaleY = zoom
                                        rotationZ = drag.value.x / w * 8f
                                    }
                                    .background(DarkroomColours.InkBlack)
                                CardRole.DEPARTING -> Modifier
                                    .fillMaxSize()
                                    .graphicsLayer {
                                        val o = departing?.offset?.value ?: Offset.Zero
                                        translationX = o.x
                                        translationY = o.y
                                        rotationZ = o.x / w * 8f
                                    }
                            }
                            CullCard(
                                photo = photo,
                                photoSource = photoSource,
                                images = images,
                                wantsFullRes = role == CardRole.CURRENT && (fullQuality || zoom > 1.35f),
                                modifier = cardModifier,
                            )
                        }
                    }
                    if (current == null) {
                        Text(
                            "This photo is no longer in the folder. Swipe up to skip it.",
                            color = DarkroomColours.AshMuted,
                            fontSize = 14.sp,
                            modifier = Modifier.align(Alignment.Center).padding(24.dp),
                        )
                    }

                    val gesture = CullSwipe.direction(drag.value.x, drag.value.y, slop = 1f)
                    val progress = CullSwipe.progress(
                        drag.value.x, drag.value.y,
                        areaSize.width.toFloat().coerceAtLeast(1f), areaSize.height.toFloat().coerceAtLeast(1f),
                    )
                    if (gesture != null && progress > 0.15f) {
                        DecisionLabel(
                            gesture = gesture,
                            committed = progress >= 1f,
                            modifier = Modifier
                                .align(Alignment.TopCenter)
                                .padding(top = 16.dp)
                                .graphicsLayer { alpha = progress.coerceIn(0f, 1f) },
                        )
                    }
                }
            }
        }

        if (!cull.isFinished && duel == null) {
            CullActionBar(
                stars = current?.effectiveStars ?: 0,
                burst = cull.burstAhead?.size,
                onReject = { commit(CullDecision.REJECT) },
                onSkip = { commit(CullDecision.SKIP) },
                onPick = { commit(CullDecision.PICK) },
                onRate = { n -> commit(CullDecision.RATE, n) },
                onBurst = { openDuel(cull.burstAhead) },
                onCompare = { openDuel(listOfNotNull(cull.currentId, cull.nextId)) },
            )
        }
    }
}

private const val PEEK_DELAY_MS = 350L
private const val PEEK_ZOOM = 3f

private enum class CardRole { NEXT, CURRENT, DEPARTING }

private class Departing(
    val photo: PhotoWithCull,
    val decision: CullDecision,
    val offset: Animatable<Offset, AnimationVector2D>,
    val target: Offset,
)

/**
 * The culling screen's drag: one finger swipes (or pans when zoomed in), two fingers pinch. Reports the swipe's
 * offset as it goes, a tick when it crosses the commit point, and the [CullGesture] it ends with (null = spring back).
 */
private suspend fun androidx.compose.ui.input.pointer.PointerInputScope.cullGestures(
    onEnd: () -> Unit,
    areaSize: () -> IntSize,
    zoom: () -> Float,
    onZoom: (focal: Offset, factor: Float, pan: Offset) -> Unit,
    onDrag: (Offset) -> Unit,
    onThreshold: () -> Unit,
    onRelease: (CullGesture?) -> Unit,
) {
    val slop = viewConfiguration.touchSlop
    val fling = 1200.dp.toPx()
    awaitEachGesture {
        val down = awaitFirstDown(requireUnconsumed = false)
        val tracker = VelocityTracker()
        tracker.addPointerInputChange(down)
        var total = Offset.Zero
        var swiping = false
        var zooming = false
        var pastCommit = false
        do {
            val event = awaitPointerEvent()
            val pressed = event.changes.count { it.pressed }
            if (!swiping && (pressed >= 2 || zoom() > 1.02f)) {
                val panChange = event.calculatePan()
                total += panChange
                if (pressed >= 2 || total.getDistance() > slop) zooming = true
                if (zooming) {
                    val centroid = event.calculateCentroid(useCurrent = true)
                    val size = areaSize()
                    val focal = if (centroid != Offset.Unspecified) centroid else Offset(size.width / 2f, size.height / 2f)
                    onZoom(focal, event.calculateZoom(), panChange)
                    event.changes.forEach { it.consume() }
                }
                continue
            }
            if (zooming) continue
            val change = event.changes.firstOrNull { it.id == down.id } ?: break
            if (pressed >= 2) {
                // A second finger mid-swipe: give up the swipe.
                swiping = false
                onRelease(null)
                break
            }
            total += change.positionChange()
            tracker.addPointerInputChange(change)
            if (!swiping && total.getDistance() > slop) swiping = true
            if (swiping) {
                change.consume()
                onDrag(total)
                val size = areaSize()
                val committed = CullSwipe.progress(total.x, total.y, size.width.toFloat(), size.height.toFloat()) >= 1f
                if (committed && !pastCommit) onThreshold()
                pastCommit = committed
            }
        } while (event.changes.any { it.pressed })

        onEnd()
        if (swiping) {
            val v = tracker.calculateVelocity()
            val size = areaSize()
            onRelease(
                CullSwipe.release(
                    total.x, total.y, v.x, v.y,
                    size.width.toFloat(), size.height.toFloat(), fling, slop,
                ),
            )
        }
    }
}

/** Zoom to [target] keeping [focal] in place, plus [panBy]; returns the new zoom and pan, clamped to the photo. */
private fun zoomedAround(
    focal: Offset,
    target: Float,
    zoom: Float,
    pan: Offset,
    size: IntSize,
    panBy: Offset = Offset.Zero,
): Pair<Float, Offset> {
    val z = target.coerceIn(1f, 6f)
    if (z <= 1.02f || size.width == 0 || size.height == 0) return 1f to Offset.Zero
    val anchor = focal - Offset(size.width / 2f, size.height / 2f)
    val raw = anchor - (anchor - pan) * (z / zoom) + panBy
    val maxX = size.width * (z - 1f) / 2f
    val maxY = size.height * (z - 1f) / 2f
    return z to Offset(raw.x.coerceIn(-maxX, maxX), raw.y.coerceIn(-maxY, maxY))
}

@Composable
private fun CullCard(
    photo: PhotoWithCull,
    photoSource: PhotoSource,
    images: ImageRepository,
    wantsFullRes: Boolean,
    modifier: Modifier,
) {
    // The grid's thumbnail at once, then the screen-sized picture (usually prefetched already).
    val preview by produceState<Bitmap?>(initialValue = null, key1 = photo.id, key2 = photo.editKey) {
        val started = SystemClock.elapsedRealtime()
        val ready = images.hasCullBitmap(photoSource, photo)
        if (!ready) value = images.peekThumbnail(photoSource, photo)
        coroutineScope {
            val sharp = async { images.loadCullBitmap(photoSource, photo) }
            if (!ready && value == null) {
                // No thumbnail yet (the grid never reached it): a small quick one beats a spinner while the big one decodes.
                images.loadThumbnail(photoSource, photo, maxPx = 512, priority = DecodePriority.SCREEN)?.let {
                    if (!sharp.isCompleted) value = it
                }
            }
            sharp.await()?.let { value = it }
        }
        if (!ready) Log.d("RawBoyCull", "${photo.fileName}: waited ${SystemClock.elapsedRealtime() - started} ms for the sharp picture")
    }
    var full by remember(photo.id) { mutableStateOf<Bitmap?>(null) }
    var loadingFull by remember(photo.id) { mutableStateOf(false) }
    LaunchedEffect(photo.id, wantsFullRes) {
        if (wantsFullRes && full == null) {
            loadingFull = true
            full = images.loadFullResBitmap(photoSource, photo)
            loadingFull = false
        }
    }
    val bmp = if (wantsFullRes) full ?: preview else preview
    Box(modifier = modifier, contentAlignment = Alignment.Center) {
        if (bmp != null) {
            Image(
                bitmap = bmp.asImageBitmap(),
                contentDescription = photo.relPath,
                contentScale = ContentScale.Fit,
                modifier = Modifier.fillMaxSize(),
            )
            if (wantsFullRes && loadingFull) {
                CircularProgressIndicator(
                    color = DarkroomColours.SafelightAmber,
                    strokeWidth = 2.dp,
                    modifier = Modifier.align(Alignment.BottomEnd).padding(16.dp).size(20.dp),
                )
            }
        } else {
            CircularProgressIndicator(color = DarkroomColours.SafelightAmber, strokeWidth = 2.dp)
        }
    }
}

@Composable
private fun DecisionLabel(gesture: CullGesture, committed: Boolean, modifier: Modifier) {
    val (text, colour) = when (gesture) {
        CullGesture.PICK -> "Pick" to DarkroomColours.SafelightAmber
        CullGesture.REJECT -> "Reject" to DarkroomColours.WarningRed
        CullGesture.SKIP -> "Skip" to DarkroomColours.AshMuted
        CullGesture.UNDO -> "Undo" to DarkroomColours.PaperWhite
    }
    val ink = if (gesture == CullGesture.PICK) DarkroomColours.AmberInk else DarkroomColours.InkBlack
    Surface(
        modifier = modifier,
        color = if (committed) colour else DarkroomColours.GraphiteSurface,
        shape = RoundedCornerShape(6.dp),
    ) {
        Text(
            text,
            color = if (committed) ink else colour,
            fontSize = 14.sp,
            fontWeight = FontWeight.SemiBold,
            modifier = Modifier.padding(horizontal = 14.dp, vertical = 6.dp),
        )
    }
}

@Composable
private fun CullTopBar(
    cull: CullUiState,
    photo: PhotoWithCull?,
    fullQuality: Boolean,
    onToggleFull: () -> Unit,
    onClose: () -> Unit,
    onUndo: () -> Unit,
    onRestart: () -> Unit,
) {
    Surface(color = DarkroomColours.GraphiteSurface) {
        Column(modifier = Modifier.statusBarsPadding().displayCutoutPadding()) {
            Row(
                modifier = Modifier.fillMaxWidth().padding(horizontal = 4.dp, vertical = 2.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                IconButton(onClick = onClose) {
                    Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back", tint = DarkroomColours.PaperWhite)
                }
                Column(modifier = Modifier.weight(1f)) {
                    val position = (cull.index + 1).coerceAtMost(cull.total)
                    Text(
                        "$position / ${cull.total} · ${cull.scope.label}",
                        color = DarkroomColours.PaperWhite,
                        fontSize = 14.sp,
                        fontWeight = FontWeight.Medium,
                    )
                    Text(
                        cullCounts(cull) + (photo?.let { " · " + it.fileName + ratingNote(it) } ?: ""),
                        color = DarkroomColours.AshMuted,
                        fontSize = 11.sp,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
                if (!cull.isFinished) {
                    TextButton(onClick = onToggleFull) {
                        Text(
                            "Full",
                            color = if (fullQuality) DarkroomColours.SafelightAmber else DarkroomColours.AshMuted,
                            fontSize = 12.sp,
                            fontWeight = if (fullQuality) FontWeight.SemiBold else FontWeight.Normal,
                        )
                    }
                }
                if (cull.resumedAt > 0 && !cull.canUndo && !cull.isFinished) {
                    TextButton(onClick = onRestart) {
                        Text("From start", color = DarkroomColours.SafelightAmber, fontSize = 12.sp)
                    }
                }
                IconButton(onClick = onUndo, enabled = cull.canUndo) {
                    Icon(
                        Icons.AutoMirrored.Filled.Undo,
                        contentDescription = "Undo",
                        tint = if (cull.canUndo) DarkroomColours.PaperWhite else DarkroomColours.Hairline,
                    )
                }
            }
            LinearProgressIndicator(
                progress = { if (cull.total == 0) 1f else cull.index.toFloat() / cull.total },
                modifier = Modifier.fillMaxWidth().height(2.dp),
                color = DarkroomColours.SafelightAmber,
                trackColor = DarkroomColours.Hairline,
                drawStopIndicator = {},
                gapSize = 0.dp,
            )
        }
    }
}

private fun cullCounts(c: CullUiState): String =
    "${c.picks} picks · ${c.rejects} rejects · ${c.skipped} skipped" + if (c.rated > 0) " · ${c.rated} rated" else ""

/** What the photo already has, so a second pass shows earlier decisions. */
private fun ratingNote(p: PhotoWithCull): String {
    val parts = buildList {
        if (p.effectiveStars > 0) add("★${p.effectiveStars}")
        when (p.effectiveFlag) {
            Flag.PICK.dbValue -> add("Pick")
            Flag.REJECT.dbValue -> add("Reject")
        }
    }
    return if (parts.isEmpty()) "" else " · " + parts.joinToString(" ")
}

@Composable
private fun CullActionBar(
    stars: Int,
    burst: Int?,
    onReject: () -> Unit,
    onSkip: () -> Unit,
    onPick: () -> Unit,
    onRate: (Int) -> Unit,
    onBurst: () -> Unit,
    onCompare: () -> Unit,
) {
    Surface(color = DarkroomColours.GraphiteSurface) {
        Column(modifier = Modifier.navigationBarsPadding()) {
            HorizontalDivider(color = DarkroomColours.Hairline)
            Row(
                modifier = Modifier.fillMaxWidth().padding(horizontal = 8.dp),
                horizontalArrangement = Arrangement.Center,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                for (n in 1..5) {
                    val filled = n <= stars
                    IconButton(onClick = { onRate(n) }, modifier = Modifier.size(44.dp)) {
                        Icon(
                            if (filled) Icons.Default.Star else Icons.Default.StarBorder,
                            contentDescription = "$n stars",
                            tint = if (filled) DarkroomColours.SafelightAmber else DarkroomColours.AshMuted,
                        )
                    }
                }
                Spacer(Modifier.weight(1f))
                if (burst != null) {
                    TextButton(onClick = onBurst) {
                        Text("Best of $burst", color = DarkroomColours.SafelightAmber, fontSize = 12.sp)
                    }
                } else {
                    TextButton(onClick = onCompare) {
                        Text("Compare", color = DarkroomColours.AshMuted, fontSize = 12.sp)
                    }
                }
            }
            Row(
                modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 2.dp),
                horizontalArrangement = Arrangement.SpaceEvenly,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                ActionButton(Icons.Default.Close, "Reject", DarkroomColours.WarningRed, onReject)
                ActionButton(Icons.Default.ArrowUpward, "Skip", DarkroomColours.AshMuted, onSkip)
                ActionButton(Icons.Default.Flag, "Pick", DarkroomColours.SafelightAmber, onPick)
            }
        }
    }
}

/**
 * "This or that": two photos, tap the better one. The kept one stays, the next photo of the run replaces the other,
 * and at the end the best is picked and the others rejected (Keep both leaves the challenger unflagged).
 */
@Composable
private fun CullDuelView(
    duel: CullDuel,
    // Changes with every choice, so the duel (not observable itself) is drawn again.
    @Suppress("UNUSED_PARAMETER") turn: Int,
    byId: Map<Long, PhotoWithCull>,
    photoSource: PhotoSource,
    images: ImageRepository,
    portrait: Boolean,
    fullQuality: Boolean,
    onChoose: (first: Boolean) -> Unit,
    onKeepBoth: () -> Unit,
    onStepBack: () -> Unit,
    onCancel: () -> Unit,
    onDone: () -> Unit,
) {
    BackHandler(onBack = onCancel)
    Column(modifier = Modifier.fillMaxSize()) {
        Row(
            modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                if (duel.isDone) "Best of ${duel.ids.size} chosen" else "Tap the better one · ${duel.round} of ${duel.rounds}",
                color = DarkroomColours.PaperWhite,
                fontSize = 13.sp,
                modifier = Modifier.weight(1f),
            )
            if (duel.canStepBack) {
                TextButton(onClick = onStepBack) { Text("Back", color = DarkroomColours.AshMuted, fontSize = 12.sp) }
            }
            TextButton(onClick = onCancel) { Text("Cancel", color = DarkroomColours.AshMuted, fontSize = 12.sp) }
        }
        val pair = listOfNotNull(duel.champion, duel.challenger.takeUnless { duel.isDone })
        val content: @Composable (Modifier) -> Unit = { mod ->
            for ((i, id) in pair.withIndex()) {
                val photo = byId[id] ?: continue
                key(id) {
                    Box(
                        modifier = mod
                            .padding(2.dp)
                            .pointerInput(id, duel.isDone) {
                                detectTapGestures(onTap = { if (!duel.isDone) onChoose(i == 0) })
                            },
                    ) {
                        CullCard(photo, photoSource, images, wantsFullRes = fullQuality, modifier = Modifier.fillMaxSize())
                    }
                }
            }
        }
        if (portrait) {
            Column(modifier = Modifier.weight(1f).fillMaxWidth()) { content(Modifier.weight(1f).fillMaxWidth()) }
        } else {
            Row(modifier = Modifier.weight(1f).fillMaxWidth()) { content(Modifier.weight(1f).fillMaxSize()) }
        }
        Row(
            modifier = Modifier.fillMaxWidth().padding(8.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally),
        ) {
            if (duel.isDone) {
                Button(
                    onClick = onDone,
                    colors = ButtonDefaults.buttonColors(
                        containerColor = DarkroomColours.SafelightAmber,
                        contentColor = DarkroomColours.AmberInk,
                    ),
                ) {
                    val rejected = duel.result().count { it.decision == CullDecision.REJECT }
                    Text("Pick this, reject $rejected")
                }
            } else {
                OutlinedButton(onClick = onKeepBoth) { Text("Keep both", color = DarkroomColours.PaperWhite) }
            }
        }
    }
}

@Composable
private fun ActionButton(
    icon: androidx.compose.ui.graphics.vector.ImageVector,
    label: String,
    tint: Color,
    onClick: () -> Unit,
) {
    TextButton(onClick = onClick, modifier = Modifier.widthIn(min = 88.dp)) {
        Icon(icon, contentDescription = null, tint = tint, modifier = Modifier.size(20.dp))
        Spacer(Modifier.size(6.dp))
        Text(label, color = DarkroomColours.PaperWhite, fontSize = 13.sp)
    }
}

@Composable
private fun CullSummary(
    cull: CullUiState,
    rejectsInFolder: Int,
    unsyncedXmpCount: Int,
    binEnabled: Boolean,
    onMoveRejectsToBin: () -> Unit,
    onWriteXmp: () -> Unit,
    onUndo: () -> Unit,
    onStart: (CullScope) -> Unit,
    onClose: () -> Unit,
) {
    Column(
        modifier = Modifier.fillMaxSize().padding(24.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp, Alignment.CenterVertically),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Text(
            "${cull.total} photos culled",
            color = DarkroomColours.PaperWhite,
            fontSize = 18.sp,
            fontWeight = FontWeight.SemiBold,
        )
        Text(cullCounts(cull), color = DarkroomColours.AshMuted, fontSize = 14.sp)
        Spacer(Modifier.height(8.dp))
        val amber = ButtonDefaults.buttonColors(
            containerColor = DarkroomColours.SafelightAmber,
            contentColor = DarkroomColours.AmberInk,
        )
        if (binEnabled && rejectsInFolder > 0) {
            Button(onClick = onMoveRejectsToBin, colors = amber) {
                Text("Move $rejectsInFolder rejects to _bin")
            }
        }
        if (unsyncedXmpCount > 0) {
            OutlinedButton(onClick = onWriteXmp) {
                Text("Write ratings to XMP ($unsyncedXmpCount)", color = DarkroomColours.PaperWhite)
            }
        }
        if (rejectsInFolder > 0) {
            OutlinedButton(onClick = { onStart(CullScope.REJECTS) }) {
                Text("Review rejects", color = DarkroomColours.PaperWhite)
            }
        }
        if (cull.scope != CullScope.PICKS && (cull.picks > 0 || cull.scope == CullScope.ALL)) {
            OutlinedButton(onClick = { onStart(CullScope.PICKS) }) {
                Text("Give the picks stars", color = DarkroomColours.PaperWhite)
            }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            if (cull.canUndo) {
                TextButton(onClick = onUndo) { Text("Undo last", color = DarkroomColours.AshMuted) }
            }
            TextButton(onClick = onClose) { Text("Back to grid", color = DarkroomColours.SafelightAmber) }
        }
    }
}

private fun haptic(view: View, decision: CullDecision) {
    val constant = when (decision) {
        CullDecision.PICK -> if (Build.VERSION.SDK_INT >= 30) HapticFeedbackConstants.CONFIRM else HapticFeedbackConstants.VIRTUAL_KEY
        CullDecision.REJECT -> if (Build.VERSION.SDK_INT >= 30) HapticFeedbackConstants.REJECT else HapticFeedbackConstants.LONG_PRESS
        CullDecision.SKIP -> HapticFeedbackConstants.KEYBOARD_TAP
        CullDecision.RATE -> if (Build.VERSION.SDK_INT >= 30) HapticFeedbackConstants.CONFIRM else HapticFeedbackConstants.VIRTUAL_KEY
    }
    perform(view, constant)
}

private fun perform(view: View, constant: Int) {
    view.performHapticFeedback(constant)
}

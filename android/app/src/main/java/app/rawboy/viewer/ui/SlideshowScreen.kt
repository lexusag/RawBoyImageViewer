package app.rawboy.viewer.ui

import android.app.Activity
import android.graphics.Bitmap
import android.view.WindowManager
import androidx.activity.compose.BackHandler
import androidx.compose.animation.Crossfade
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.interaction.MutableInteractionSource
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
import androidx.compose.foundation.layout.width
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Pause
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.SkipNext
import androidx.compose.material.icons.filled.SkipPrevious
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.rawboy.viewer.core.SlideFraming
import app.rawboy.viewer.core.Slideshow
import app.rawboy.viewer.data.PhotoWithCull
import app.rawboy.viewer.imaging.ImageRepository
import app.rawboy.viewer.sources.PhotoSource
import kotlinx.coroutines.delay
import kotlin.math.roundToInt

/**
 * A slideshow of [photos] from [start]: in order or shuffled, [seconds] per photo, each photo framed by [framing]
 * (whole, fill when the same way round as the screen, or always fill: a landscape photo on an upright screen is
 * cropped to its middle, and the other way round). Tap shows the controls; swipe steps; the screen stays on.
 */
@Composable
fun SlideshowScreen(
    photos: List<PhotoWithCull>,
    start: Int,
    photoSource: PhotoSource,
    images: ImageRepository,
    seconds: Int,
    shuffle: Boolean,
    framing: SlideFraming,
    loop: Boolean,
    onOptions: (seconds: Int, shuffle: Boolean, framing: SlideFraming, loop: Boolean) -> Unit,
    onClose: (lastPhotoId: Long?) -> Unit,
) {
    // The order is made once per show and remade only when Shuffle is switched, keeping the photo on screen first.
    var order by remember { mutableStateOf(Slideshow.order(photos.size, start, shuffle)) }
    var position by remember { mutableIntStateOf(0) }
    var playing by remember { mutableStateOf(true) }
    var showControls by remember { mutableStateOf(false) }
    var lastShuffle by remember { mutableStateOf(shuffle) }
    var restart by remember { mutableIntStateOf(0) }
    val current = photos.getOrNull(order.getOrNull(position) ?: -1)

    BackHandler { onClose(current?.id) }

    val context = LocalContext.current
    DisposableEffect(Unit) {
        val window = (context as? Activity)?.window
        window?.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        onDispose { window?.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON) }
    }

    LaunchedEffect(shuffle) {
        if (shuffle != lastShuffle) {
            lastShuffle = shuffle
            val here = order.getOrNull(position) ?: 0
            order = Slideshow.order(photos.size, here, shuffle)
            position = 0
        }
    }

    fun step(by: Int) {
        val n = order.size
        if (n == 0) return
        val next = position + by
        position = when {
            next in 0 until n -> next
            loop || by < 0 -> ((next % n) + n) % n
            else -> {
                playing = false
                position
            }
        }
        restart++
    }

    // Bitmaps of the photo on screen and the next one (prefetched), dropped as the show moves on.
    val bitmaps = remember { mutableStateMapOf<Long, Bitmap>() }
    LaunchedEffect(position, order) {
        val wanted = listOfNotNull(order.getOrNull(position), order.getOrNull((position + 1) % order.size.coerceAtLeast(1)))
            .mapNotNull { photos.getOrNull(it) }
        for (p in wanted) {
            if (bitmaps[p.id] == null) images.loadViewerBitmap(photoSource, p)?.let { bitmaps[p.id] = it }
        }
        val keep = wanted.map { it.id }.toSet()
        bitmaps.keys.filter { it !in keep }.forEach { bitmaps.remove(it) }
    }

    LaunchedEffect(playing, position, seconds, restart, current?.id) {
        if (!playing || current == null) return@LaunchedEffect
        // The timer starts once the photo is there, so slow decodes don't eat a photo's time.
        while (bitmaps[current.id] == null) delay(50)
        delay(seconds * 1000L)
        step(1)
    }

    BoxWithConstraints(
        modifier = Modifier
            .fillMaxSize()
            .background(DarkroomColours.InkBlack)
            .pointerInput(Unit) {
                var total = 0f
                detectHorizontalDragGestures(
                    onDragStart = { total = 0f },
                    onDragEnd = {
                        if (total < -60) step(1) else if (total > 60) step(-1)
                    },
                    onHorizontalDrag = { _, dx -> total += dx },
                )
            }
            .clickable(interactionSource = remember { MutableInteractionSource() }, indication = null) {
                showControls = !showControls
            },
        contentAlignment = Alignment.Center,
    ) {
        val density = LocalDensity.current
        val screenW = constraints.maxWidth.toDouble()
        val screenH = constraints.maxHeight.toDouble()
        Crossfade(targetState = current?.id, animationSpec = tween(600), label = "slide") { id ->
            val bmp = id?.let { bitmaps[it] }
            Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                if (bmp != null) {
                    val s = Slideshow.scale(bmp.width.toDouble(), bmp.height.toDouble(), screenW, screenH, framing)
                    val w = with(density) { (bmp.width * s).roundToInt().toDp() }
                    val h = with(density) { (bmp.height * s).roundToInt().toDp() }
                    // requiredSize lets a filling photo overflow the screen; the box clips it to the middle.
                    Image(
                        bitmap = bmp.asImageBitmap(),
                        contentDescription = photos.firstOrNull { it.id == id }?.fileName,
                        contentScale = ContentScale.FillBounds,
                        modifier = Modifier.requiredSize(w, h),
                    )
                } else if (id != null) {
                    CircularProgressIndicator(color = DarkroomColours.SafelightAmber)
                }
            }
        }

        if (showControls) {
            SlideshowControls(
                title = current?.fileName ?: "",
                counter = "${position + 1} / ${order.size}",
                playing = playing,
                seconds = seconds,
                shuffle = shuffle,
                framing = framing,
                loop = loop,
                onPlayPause = {
                    playing = !playing
                    restart++
                },
                onPrev = { step(-1) },
                onNext = { step(1) },
                onOptions = onOptions,
                onClose = { onClose(current?.id) },
            )
        }
    }
}

@Composable
private fun SlideshowControls(
    title: String,
    counter: String,
    playing: Boolean,
    seconds: Int,
    shuffle: Boolean,
    framing: SlideFraming,
    loop: Boolean,
    onPlayPause: () -> Unit,
    onPrev: () -> Unit,
    onNext: () -> Unit,
    onOptions: (Int, Boolean, SlideFraming, Boolean) -> Unit,
    onClose: () -> Unit,
) {
    Box(Modifier.fillMaxSize()) {
        Surface(
            color = DarkroomColours.GraphiteSurface.copy(alpha = 0.85f),
            modifier = Modifier.align(Alignment.TopCenter).fillMaxWidth(),
        ) {
            Row(
                Modifier.statusBarsPadding().padding(horizontal = 4.dp, vertical = 2.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                IconButton(onClick = onClose) {
                    Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Stop slideshow", tint = DarkroomColours.PaperWhite)
                }
                Column(Modifier.weight(1f)) {
                    Text(title, color = DarkroomColours.PaperWhite, fontSize = 14.sp, maxLines = 1)
                    Text(counter, color = DarkroomColours.AshMuted, fontSize = 11.sp)
                }
            }
        }
        Surface(
            color = DarkroomColours.GraphiteSurface.copy(alpha = 0.9f),
            modifier = Modifier.align(Alignment.BottomCenter).fillMaxWidth()
                .clickable(interactionSource = remember { MutableInteractionSource() }, indication = null) {},
        ) {
            Column(
                Modifier.navigationBarsPadding().padding(horizontal = 16.dp, vertical = 8.dp),
                verticalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.Center, verticalAlignment = Alignment.CenterVertically) {
                    IconButton(onClick = onPrev) {
                        Icon(Icons.Default.SkipPrevious, contentDescription = "Previous", tint = DarkroomColours.PaperWhite)
                    }
                    IconButton(onClick = onPlayPause) {
                        Icon(
                            if (playing) Icons.Default.Pause else Icons.Default.PlayArrow,
                            contentDescription = if (playing) "Pause" else "Play",
                            tint = DarkroomColours.SafelightAmber,
                        )
                    }
                    IconButton(onClick = onNext) {
                        Icon(Icons.Default.SkipNext, contentDescription = "Next", tint = DarkroomColours.PaperWhite)
                    }
                }
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text("${seconds} s per photo", color = DarkroomColours.PaperWhite, fontSize = 13.sp, modifier = Modifier.width(120.dp))
                    var drag by remember(seconds) { mutableStateOf(seconds.toFloat()) }
                    Slider(
                        value = drag,
                        onValueChange = { drag = it },
                        onValueChangeFinished = { onOptions(drag.roundToInt(), shuffle, framing, loop) },
                        valueRange = Slideshow.MIN_SECONDS.toFloat()..Slideshow.MAX_SECONDS.toFloat(),
                        steps = Slideshow.MAX_SECONDS - Slideshow.MIN_SECONDS - 1,
                        colors = SliderDefaults.colors(
                            thumbColor = DarkroomColours.SafelightAmber,
                            activeTrackColor = DarkroomColours.SafelightAmber,
                            inactiveTrackColor = DarkroomColours.Hairline,
                            activeTickColor = Color0,
                            inactiveTickColor = Color0,
                        ),
                        modifier = Modifier.weight(1f),
                    )
                }
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    ChoiceChip("In order", !shuffle) { onOptions(seconds, false, framing, loop) }
                    ChoiceChip("Shuffle", shuffle) { onOptions(seconds, true, framing, loop) }
                    ChoiceChip("Loop", loop) { onOptions(seconds, shuffle, framing, !loop) }
                }
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    SlideFraming.entries.forEach { f ->
                        ChoiceChip(f.label, framing == f) { onOptions(seconds, shuffle, f, loop) }
                    }
                }
                Text(framing.help, color = DarkroomColours.AshMuted, fontSize = 12.sp)
            }
        }
    }
}

private val Color0 = androidx.compose.ui.graphics.Color.Transparent

/** A RawBoy-styled filter chip used across the new tools' sheets. */
@Composable
fun ChoiceChip(label: String, selected: Boolean, onClick: () -> Unit) {
    FilterChip(
        selected = selected,
        onClick = onClick,
        label = { Text(label, fontSize = 12.sp) },
        colors = FilterChipDefaults.filterChipColors(
            containerColor = DarkroomColours.GraphiteRaised,
            labelColor = DarkroomColours.PaperWhite,
            selectedContainerColor = DarkroomColours.SafelightAmber,
            selectedLabelColor = DarkroomColours.AmberInk,
        ),
    )
}

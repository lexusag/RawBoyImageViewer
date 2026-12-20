package app.rawboy.viewer.ui

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.rawboy.viewer.core.ExportCrop
import app.rawboy.viewer.core.ExportOptions
import app.rawboy.viewer.core.RenameItem
import app.rawboy.viewer.core.RenamePlan
import app.rawboy.viewer.core.RenameReplace
import app.rawboy.viewer.core.RenameTemplate
import app.rawboy.viewer.imaging.MetadataTag
import kotlinx.coroutines.delay
import kotlin.math.roundToInt

@Composable
private fun SheetTitle(text: String, sub: String? = null) {
    Column {
        Text(text, color = DarkroomColours.PaperWhite, fontSize = 18.sp, fontWeight = FontWeight.Medium)
        if (sub != null) Text(sub, color = DarkroomColours.AshMuted, fontSize = 12.sp)
    }
}

@Composable
private fun Label(text: String) = Text(text, color = DarkroomColours.AshMuted, fontSize = 12.sp)

@Composable
private fun fieldColours() = OutlinedTextFieldDefaults.colors(
    focusedTextColor = DarkroomColours.PaperWhite,
    unfocusedTextColor = DarkroomColours.PaperWhite,
    focusedBorderColor = DarkroomColours.SafelightAmber,
    unfocusedBorderColor = DarkroomColours.Hairline,
    cursorColor = DarkroomColours.SafelightAmber,
    focusedLabelColor = DarkroomColours.SafelightAmber,
    unfocusedLabelColor = DarkroomColours.AshMuted,
)

@Composable
private fun AmberButton(text: String, enabled: Boolean = true, modifier: Modifier = Modifier, onClick: () -> Unit) {
    Button(
        onClick = onClick,
        enabled = enabled,
        modifier = modifier,
        colors = ButtonDefaults.buttonColors(
            containerColor = DarkroomColours.SafelightAmber,
            contentColor = DarkroomColours.AmberInk,
        ),
    ) { Text(text) }
}

@Composable
private fun SwitchRow(label: String, checked: Boolean, onChange: (Boolean) -> Unit) {
    Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth()) {
        Text(label, color = DarkroomColours.PaperWhite, fontSize = 14.sp, modifier = Modifier.weight(1f))
        Switch(
            checked = checked,
            onCheckedChange = onChange,
            colors = SwitchDefaults.colors(
                checkedThumbColor = DarkroomColours.AmberInk,
                checkedTrackColor = DarkroomColours.SafelightAmber,
            ),
        )
    }
}

// --- Export ---

/**
 * The export sheet, as the Mac's: size (full, 5000, 4000, 3000, 2000, 1080 or a typed long edge), a fixed ratio, JPEG quality and
 * whether the location stays. Instagram sets 1440 px on the short side at 3:4 in one tap. JPEGs go to `_export`.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ExportSheet(
    count: Int,
    initial: ExportOptions,
    onExport: (ExportOptions, share: Boolean) -> Unit,
    onDismiss: () -> Unit,
) {
    var o by remember { mutableStateOf(initial) }
    var custom by remember {
        mutableStateOf(
            (initial.longEdge?.takeIf { it !in ExportOptions.SIZES } ?: initial.customLongEdge)?.toString() ?: "",
        )
    }
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = DarkroomColours.GraphiteSurface,
    ) {
        Column(
            Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(horizontal = 20.dp, vertical = 8.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            SheetTitle(
                "Export ${if (count == 1) "1 photo" else "$count photos"}",
                "JPEGs into ${ExportOptions.FOLDER_NAME} beside the photos, with turns and crops",
            )
            OutlinedButton(onClick = { o = ExportOptions.instagram(o) }) {
                Text(
                    if (o.isInstagram) "Instagram: 1440 px short side, ${o.crop?.label}" else "Instagram",
                    color = if (o.isInstagram) DarkroomColours.SafelightAmber else DarkroomColours.PaperWhite,
                )
            }
            Label("Long edge")
            Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                ExportOptions.SIZES.forEach { size ->
                    ChoiceChip(
                        size?.let { "$it px" } ?: "Full size",
                        o.shortEdge == null && o.longEdge == size,
                    ) {
                        o = o.copy(longEdge = size, shortEdge = null)
                    }
                }
            }
            OutlinedTextField(
                value = custom,
                onValueChange = { t ->
                    custom = t.filter { it.isDigit() }.take(5)
                    ExportOptions.parseLongEdge(custom)?.let { o = o.copy(longEdge = it, shortEdge = null, customLongEdge = it) }
                },
                label = { Text("Other long edge (px)") },
                singleLine = true,
                isError = custom.isNotEmpty() && ExportOptions.parseLongEdge(custom) == null,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                colors = fieldColours(),
                modifier = Modifier.fillMaxWidth(),
            )
            Label("Crop to")
            Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                ChoiceChip("As is", o.crop == null) { o = o.copy(crop = null) }
                ExportCrop.entries.forEach { c -> ChoiceChip(c.label, o.crop == c) { o = o.copy(crop = c) } }
            }
            Label("JPEG quality ${o.quality}")
            Slider(
                value = o.quality.toFloat(),
                onValueChange = { o = o.copy(quality = it.roundToInt()) },
                valueRange = 50f..100f,
                colors = SliderDefaults.colors(
                    thumbColor = DarkroomColours.SafelightAmber,
                    activeTrackColor = DarkroomColours.SafelightAmber,
                    inactiveTrackColor = DarkroomColours.Hairline,
                ),
            )
            SwitchRow("Remove location", o.removeLocation) { o = o.copy(removeLocation = it) }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth().padding(bottom = 16.dp)) {
                TextButton(onClick = onDismiss) { Text("Cancel", color = DarkroomColours.AshMuted) }
                Spacer(Modifier.weight(1f))
                OutlinedButton(onClick = { onExport(o, true) }) { Text("Export and share", color = DarkroomColours.PaperWhite) }
                AmberButton("Export") { onExport(o, false) }
            }
        }
    }
}

// --- Rename ---

/**
 * Batch rename with a template, as the Mac's: keywords in braces, ### for a number, find and replace (plain or a
 * regular expression, before or after the template), and a preview of every new name with what blocks it.
 * A photo's RAW, JPEG and sidecars are renamed together.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun RenameSheet(
    count: Int,
    preview: suspend (template: String, start: Int, literal: Boolean, replace: RenameReplace) -> List<RenameItem>,
    onRename: (template: String, start: Int, literal: Boolean, replace: RenameReplace) -> Unit,
    onDismiss: () -> Unit,
) {
    var template by remember { mutableStateOf("{date}_###") }
    var start by remember { mutableStateOf("1") }
    var literal by remember { mutableStateOf(false) }
    var find by remember { mutableStateOf("") }
    var replaceWith by remember { mutableStateOf("") }
    var regex by remember { mutableStateOf(false) }
    var beforeTemplate by remember { mutableStateOf(false) }
    var items by remember { mutableStateOf<List<RenameItem>>(emptyList()) }
    val replace = RenameReplace(
        find = find,
        replace = replaceWith,
        regex = regex,
        target = if (beforeTemplate) RenameReplace.Target.ORIGINAL else RenameReplace.Target.RESULT,
    )
    val startNumber = start.toIntOrNull() ?: 1

    LaunchedEffect(template, startNumber, literal, replace) {
        delay(150)
        items = preview(template, startNumber, literal, replace)
    }

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = DarkroomColours.GraphiteSurface,
    ) {
        Column(
            Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 8.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            SheetTitle("Rename ${if (count == 1) "1 photo" else "$count photos"}", "RAW, JPEG and sidecars keep the same name")
            OutlinedTextField(
                value = template,
                onValueChange = { template = it },
                label = { Text("Name") },
                singleLine = true,
                colors = fieldColours(),
                modifier = Modifier.fillMaxWidth(),
            )
            Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                RenameTemplate.KEYWORDS.forEach { (key, _) ->
                    ChoiceChip(key, false) { template += key }
                }
            }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                OutlinedTextField(
                    value = start,
                    onValueChange = { start = it.filter { c -> c.isDigit() }.take(6) },
                    label = { Text("First number") },
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                    colors = fieldColours(),
                    modifier = Modifier.width(140.dp),
                )
                ChoiceChip("Keywords off", literal) { literal = !literal }
            }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedTextField(
                    value = find,
                    onValueChange = { find = it },
                    label = { Text("Find") },
                    singleLine = true,
                    isError = replace.error != null,
                    colors = fieldColours(),
                    modifier = Modifier.weight(1f),
                )
                OutlinedTextField(
                    value = replaceWith,
                    onValueChange = { replaceWith = it },
                    label = { Text("Replace with") },
                    singleLine = true,
                    colors = fieldColours(),
                    modifier = Modifier.weight(1f),
                )
            }
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                ChoiceChip("Regular expression", regex) { regex = !regex }
                ChoiceChip("In the old name", beforeTemplate) { beforeTemplate = !beforeTemplate }
            }
            replace.error?.let { Text(it, color = DarkroomColours.WarningRed, fontSize = 12.sp) }
            HorizontalDivider(color = DarkroomColours.Hairline)
            LazyColumn(Modifier.fillMaxWidth().heightIn(max = 220.dp)) {
                items(items) { item ->
                    val conflict = item.status as? RenameItem.Status.Conflict
                    Column(Modifier.padding(vertical = 3.dp)) {
                        Text(item.id, color = DarkroomColours.AshMuted, fontSize = 11.sp, maxLines = 1)
                        Text(
                            "→ ${item.newMain}" + (conflict?.let { "  (${it.reason})" } ?: ""),
                            color = when {
                                conflict != null -> DarkroomColours.WarningRed
                                item.status == RenameItem.Status.Unchanged -> DarkroomColours.AshMuted
                                else -> DarkroomColours.PaperWhite
                            },
                            fontSize = 13.sp,
                            maxLines = 1,
                        )
                    }
                }
            }
            Row(Modifier.fillMaxWidth().padding(bottom = 16.dp), verticalAlignment = Alignment.CenterVertically) {
                TextButton(onClick = onDismiss) { Text("Cancel", color = DarkroomColours.AshMuted) }
                Spacer(Modifier.weight(1f))
                AmberButton("Rename", enabled = RenamePlan.canApply(items)) {
                    onRename(template, startNumber, literal, replace)
                }
            }
        }
    }
}

// --- Copy / Move ---

/** Where to copy or move photos: a recent folder or one picked with the system's folder picker. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun TransferSheet(
    count: Int,
    canMove: Boolean,
    initialMove: Boolean,
    recents: List<Pair<String, String>>,
    onRecent: (uri: String, move: Boolean) -> Unit,
    onPick: (move: Boolean) -> Unit,
    onDismiss: () -> Unit,
) {
    var move by remember { mutableStateOf(initialMove && canMove) }
    ModalBottomSheet(onDismissRequest = onDismiss, containerColor = DarkroomColours.GraphiteSurface) {
        Column(
            Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 8.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            SheetTitle(
                "${if (move) "Move" else "Copy"} ${if (count == 1) "1 photo" else "$count photos"}",
                "With the JPEG beside a raw and the sidecars; a taken name gets -1, -2…",
            )
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                ChoiceChip("Copy", !move) { move = false }
                if (canMove) ChoiceChip("Move", move) { move = true }
            }
            if (!canMove) Label("Moving works in a picked folder, not in Pictures & DCIM.")
            if (recents.isNotEmpty()) {
                Label("Recent folders")
                recents.forEach { (uri, label) ->
                    Text(
                        label,
                        color = DarkroomColours.PaperWhite,
                        fontSize = 14.sp,
                        modifier = Modifier.fillMaxWidth().clickable { onRecent(uri, move) }.padding(vertical = 10.dp),
                    )
                }
            }
            Row(Modifier.fillMaxWidth().padding(bottom = 16.dp)) {
                TextButton(onClick = onDismiss) { Text("Cancel", color = DarkroomColours.AshMuted) }
                Spacer(Modifier.weight(1f))
                AmberButton("Choose folder…") { onPick(move) }
            }
        }
    }
}

// --- All metadata ---

/** Every tag of a photo, grouped, with a search; a tap copies a line. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun MetadataSheet(
    title: String,
    load: suspend () -> List<MetadataTag>,
    onDismiss: () -> Unit,
) {
    var tags by remember { mutableStateOf<List<MetadataTag>?>(null) }
    var query by remember { mutableStateOf("") }
    val context = LocalContext.current
    LaunchedEffect(Unit) { tags = load() }
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = DarkroomColours.GraphiteSurface,
    ) {
        Column(Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            SheetTitle("All metadata", title)
            OutlinedTextField(
                value = query,
                onValueChange = { query = it },
                label = { Text("Search") },
                singleLine = true,
                colors = fieldColours(),
                modifier = Modifier.fillMaxWidth(),
            )
            val all = tags
            if (all == null) {
                Label("Reading…")
            } else {
                val shown = all.filter {
                    query.isBlank() || it.name.contains(query, true) || it.value.contains(query, true) || it.group.contains(query, true)
                }
                if (shown.isEmpty()) Label(if (all.isEmpty()) "No metadata found" else "Nothing matches")
                LazyColumn(Modifier.fillMaxWidth().heightIn(max = 520.dp)) {
                    var lastGroup: String? = null
                    shown.forEach { tag ->
                        if (tag.group != lastGroup) {
                            val g = tag.group
                            lastGroup = g
                            item {
                                Text(
                                    g,
                                    color = DarkroomColours.SafelightAmber,
                                    fontSize = 12.sp,
                                    fontWeight = FontWeight.Medium,
                                    modifier = Modifier.padding(top = 10.dp, bottom = 2.dp),
                                )
                            }
                        }
                        item {
                            Row(
                                Modifier.fillMaxWidth()
                                    .clickable {
                                        val cm = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                                        cm.setPrimaryClip(ClipData.newPlainText(tag.name, "${tag.name}: ${tag.value}"))
                                    }
                                    .padding(vertical = 3.dp),
                            ) {
                                Text(tag.name, color = DarkroomColours.AshMuted, fontSize = 12.sp, modifier = Modifier.width(150.dp))
                                Text(tag.value, color = DarkroomColours.PaperWhite, fontSize = 12.sp, fontFamily = FontFamily.Monospace)
                            }
                        }
                    }
                    item { Spacer(Modifier.padding(bottom = 24.dp)) }
                }
            }
        }
    }
}

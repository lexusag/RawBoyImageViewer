package app.rawboy.viewer.ui

import androidx.compose.foundation.layout.Box
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.Color

/** The tools a photo (or a selection) can be handed to from the viewer's and the grid's More menus. */
enum class PhotoAction(val label: String) {
    SLIDESHOW("Slideshow"),
    COMPARE("Compare"),
    ROTATE_LEFT("Rotate left"),
    ROTATE_RIGHT("Rotate right"),
    CROP("Crop…"),
    EXPORT("Export…"),
    COPY_TO("Copy to…"),
    MOVE_TO("Move to…"),
    RENAME("Rename…"),
    METADATA("All metadata"),
}

/**
 * A More (⋮) button opening [actions]; [onAction] gets the one chosen. A divider goes before Export and before All
 * metadata, so viewing, turning and file work read as groups.
 */
@Composable
fun PhotoActionsMenu(
    actions: List<PhotoAction>,
    onAction: (PhotoAction) -> Unit,
    tint: Color = DarkroomColours.PaperWhite,
) {
    var open by remember { mutableStateOf(false) }
    Box {
        IconButton(onClick = { open = true }) {
            Icon(Icons.Default.MoreVert, contentDescription = "More", tint = tint)
        }
        DropdownMenu(
            expanded = open,
            onDismissRequest = { open = false },
            containerColor = DarkroomColours.GraphiteRaised,
        ) {
            actions.forEachIndexed { i, a ->
                if (i > 0 && (a == PhotoAction.EXPORT || a == PhotoAction.METADATA || a == PhotoAction.ROTATE_LEFT)) {
                    HorizontalDivider(color = DarkroomColours.Hairline)
                }
                DropdownMenuItem(
                    text = { Text(a.label, color = DarkroomColours.PaperWhite) },
                    onClick = {
                        open = false
                        onAction(a)
                    },
                )
            }
        }
    }
}

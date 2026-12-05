package app.rawboy.viewer

import android.Manifest
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.MediaStore
import android.view.KeyEvent
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.IntentSenderRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.activity.viewModels
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.ui.Alignment
import androidx.compose.ui.unit.dp
import androidx.compose.material3.windowsizeclass.ExperimentalMaterial3WindowSizeClassApi
import androidx.compose.material3.windowsizeclass.WindowHeightSizeClass
import androidx.compose.material3.windowsizeclass.WindowWidthSizeClass
import androidx.compose.material3.windowsizeclass.calculateWindowSizeClass
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import app.rawboy.viewer.handoff.AutoImportMode
import app.rawboy.viewer.core.CullDecision
import app.rawboy.viewer.core.FlagFilter
import app.rawboy.viewer.ui.BrowserScreen
import app.rawboy.viewer.ui.CollageScreen
import app.rawboy.viewer.ui.CompareScreen
import app.rawboy.viewer.ui.CropScreen
import app.rawboy.viewer.ui.DarkroomColours
import app.rawboy.viewer.ui.ExportSheet
import app.rawboy.viewer.ui.MetadataSheet
import app.rawboy.viewer.ui.RenameSheet
import app.rawboy.viewer.ui.SlideshowScreen
import app.rawboy.viewer.ui.TransferSheet
import app.rawboy.viewer.ui.CullScreen
import app.rawboy.viewer.ui.DeleteConfirmDialog
import app.rawboy.viewer.ui.FullScreenViewer
import app.rawboy.viewer.ui.HelpDialog
import app.rawboy.viewer.ui.RawBoyViewerTheme
import app.rawboy.viewer.ui.SendToAutoSheet
import app.rawboy.viewer.ui.SettingsDialog
import app.rawboy.viewer.ui.ViewerViewModel
import app.rawboy.viewer.ui.XmpConflictDialog
import app.rawboy.viewer.ui.XmpResultDialog

class MainActivity : ComponentActivity() {
    private val viewModel: ViewerViewModel by viewModels()

    @OptIn(ExperimentalMaterial3WindowSizeClassApi::class)
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge(
            statusBarStyle = SystemBarStyle.dark(Color.TRANSPARENT),
            navigationBarStyle = SystemBarStyle.dark(Color.TRANSPARENT),
        )
        setContent {
            RawBoyViewerTheme {
                val windowSize = calculateWindowSizeClass(this)
                val isCompactHeight = windowSize.heightSizeClass == WindowHeightSizeClass.Compact
                val isExpanded = windowSize.widthSizeClass != WindowWidthSizeClass.Compact && !isCompactHeight
                val state by viewModel.state.collectAsState()
                val photoSource by viewModel.activePhotoSource.collectAsState()

                val picturesInitialUri = Uri.parse("content://com.android.externalstorage.documents/document/primary:Pictures")

                val folderPicker = rememberLauncherForActivityResult(
                    contract = ActivityResultContracts.OpenDocumentTree(),
                ) { uri: Uri? ->
                    if (uri != null) viewModel.openFolder(uri, persistPermission = true)
                }

                val defaultFolderPicker = rememberLauncherForActivityResult(
                    contract = ActivityResultContracts.OpenDocumentTree(),
                ) { uri: Uri? ->
                    if (uri != null) viewModel.setDefaultFolder(uri)
                }

                var transferMove by rememberSaveable { mutableStateOf(false) }
                val transferPicker = rememberLauncherForActivityResult(
                    contract = ActivityResultContracts.OpenDocumentTree(),
                ) { uri: Uri? ->
                    if (uri != null) viewModel.transferTo(uri, transferMove, persist = true)
                    else viewModel.dismissTransfer()
                }

                val mediaPermissionLauncher = rememberLauncherForActivityResult(
                    contract = ActivityResultContracts.RequestMultiplePermissions(),
                ) { results ->
                    if (results.values.any { it }) {
                        viewModel.openPicturesGallery()
                    }
                }

                fun openPicturesWithPermission() {
                    if (viewModel.hasMediaPermission()) {
                        viewModel.openPicturesGallery()
                    } else {
                        val perms = if (Build.VERSION.SDK_INT >= 33) {
                            arrayOf(Manifest.permission.READ_MEDIA_IMAGES, Manifest.permission.READ_MEDIA_VIDEO)
                        } else {
                            arrayOf(Manifest.permission.READ_EXTERNAL_STORAGE)
                        }
                        mediaPermissionLauncher.launch(perms)
                    }
                }

                var askedInitialPermission by rememberSaveable { mutableStateOf(false) }
                LaunchedEffect(state.prefsLoaded, state.activeSource, state.prefs.lastFolderUri) {
                    if (state.prefsLoaded && !askedInitialPermission && state.activeSource == null && state.prefs.lastFolderUri == null) {
                        askedInitialPermission = true
                        openPicturesWithPermission()
                    }
                }

                val mediaDeleteLauncher = rememberLauncherForActivityResult(
                    contract = ActivityResultContracts.StartIntentSenderForResult(),
                ) { res ->
                    viewModel.onMediaStoreDeleteResult(res.resultCode == RESULT_OK)
                }

                LaunchedEffect(state.pendingMediaStoreDeleteUris) {
                    val uris = state.pendingMediaStoreDeleteUris ?: return@LaunchedEffect
                    if (Build.VERSION.SDK_INT >= 30 && uris.isNotEmpty()) {
                        runCatching {
                            val pi = MediaStore.createDeleteRequest(contentResolver, uris)
                            mediaDeleteLauncher.launch(IntentSenderRequest.Builder(pi.intentSender).build())
                        }.onFailure {
                            viewModel.onMediaStoreDeleteResult(false)
                        }
                    }
                }

                // Keep BrowserScreen mounted underneath FullScreenViewer so LazyVerticalGrid keeps its exact scroll offset.
                Box(modifier = Modifier.fillMaxSize()) {
                    BrowserScreen(
                        state = state,
                        photoSource = photoSource,
                        images = viewModel.images,
                        isExpanded = isExpanded,
                        onPickFolder = { folderPicker.launch(picturesInitialUri) },
                        onOpenPictures = { openPicturesWithPermission() },
                        onSelectSource = viewModel::openSource,
                        onOpenPhoto = viewModel::openViewer,
                        onToggleSelect = viewModel::toggleSelect,
                        onSelectAll = viewModel::selectAllVisible,
                        onClearSelection = viewModel::clearSelection,
                        onToggleFolderCollapsed = viewModel::toggleFolderCollapsed,
                        onSetAllFoldersCollapsed = viewModel::setAllFoldersCollapsed,
                        onToggleSelectFolder = viewModel::toggleSelectFolder,
                        onSetFilter = viewModel::setFilter,
                        onSetMinStars = viewModel::setMinStars,
                        onSetSortOrder = viewModel::setSortOrder,
                        onRefresh = viewModel::refreshFolder,
                        onRateSelected = { s -> viewModel.ratePhotos(state.selectedIds.toList(), s) },
                        onFlagSelected = { f -> viewModel.flagPhotos(state.selectedIds.toList(), f) },
                        onUndo = viewModel::undo,
                        onWriteXmp = viewModel::requestWriteXmp,
                        onSendToRawBoy = viewModel::sendToRawBoy,
                        onSendToRawBoyAuto = viewModel::openAutoSendSheet,
                        onShare = viewModel::shareTargets,
                        onDelete = viewModel::requestDelete,
                        onMoveRejectsToBin = viewModel::moveRejectsToBin,
                        onRestoreFromBin = viewModel::restoreFromBin,
                        onOpenSettings = viewModel::openSettings,
                        onOpenHelp = viewModel::openHelp,
                        onClearStatus = viewModel::clearStatus,
                        cullCount = { scope -> viewModel.cullCandidates(scope, state).size },
                        cullFolders = { scope -> viewModel.cullFolders(scope, state) },
                        onStartCull = { scope, folder -> viewModel.startCull(scope, folder = folder) },
                        onCollage = viewModel::openCollage,
                        onAction = viewModel::photoAction,
                    )

                    val viewerId = state.viewerPhotoId
                    if (viewerId != null && photoSource != null && state.visiblePhotos.isNotEmpty()) {
                        FullScreenViewer(
                            photos = state.visiblePhotos,
                            initialPhotoId = viewerId,
                            photoSource = photoSource!!,
                            images = viewModel.images,
                            isExpanded = isExpanded,
                            overlayChrome = isCompactHeight,
                            autoAdvance = state.prefs.autoAdvanceAfterRating,
                            canUndo = state.canUndo,
                            rawBoyInstalled = state.rawBoyInstalled,
                            onClose = viewModel::closeViewer,
                            onRate = { id, stars -> viewModel.ratePhotos(listOf(id), stars) },
                            onFlag = { id, flag -> viewModel.flagPhotos(listOf(id), flag) },
                            onUndo = viewModel::undo,
                            onPrefetch = viewModel::prefetchAround,
                            onSendToRawBoy = { photo -> viewModel.sendToRawBoy(listOf(photo)) },
                            onSendToRawBoyAuto = { photo -> viewModel.openAutoSendSheet(listOf(photo)) },
                            onShare = { photo -> viewModel.shareTargets(listOf(photo)) },
                            onDelete = { photo -> viewModel.requestDelete(listOf(photo)) },
                            onAction = { action, photo -> viewModel.photoAction(action, listOf(photo)) },
                        )
                    }
                }

                val cull = state.cull
                if (cull != null && photoSource != null) {
                    CullScreen(
                        cull = cull,
                        photos = state.allPhotos,
                        photoSource = photoSource!!,
                        images = viewModel.images,
                        rejectsInFolder = state.filterCounts[FlagFilter.REJECTS] ?: 0,
                        unsyncedXmpCount = state.unsyncedXmpCount,
                        binEnabled = state.prefs.enableBinOption,
                        requests = viewModel.cullRequests,
                        onDecide = viewModel::cullDecide,
                        onDecideRun = viewModel::cullDecideRun,
                        onUndo = viewModel::cullUndo,
                        onRestart = viewModel::restartCull,
                        onClose = viewModel::closeCull,
                        onMoveRejectsToBin = viewModel::finishCullMovingRejects,
                        onWriteXmp = { viewModel.requestWriteXmp(false) },
                        onStart = { scope -> viewModel.startCull(scope, fromStart = true, folder = state.cull?.folder) },
                    )
                }

                if (state.collageTargets.isNotEmpty() && photoSource != null) {
                    CollageScreen(
                        photos = state.collageTargets,
                        photoSource = photoSource!!,
                        images = viewModel.images,
                        onSave = { viewModel.saveCollage(it) },
                        onClose = viewModel::closeCollage,
                    )
                }

                val show = state.slideshow
                if (show != null && photoSource != null) {
                    SlideshowScreen(
                        photos = show.photos,
                        start = show.start,
                        photoSource = photoSource!!,
                        images = viewModel.images,
                        seconds = state.prefs.slideshowSeconds,
                        shuffle = state.prefs.slideshowShuffle,
                        framing = state.prefs.slideshowFraming,
                        loop = state.prefs.slideshowLoop,
                        onOptions = viewModel::setSlideshowOptions,
                        onClose = { viewModel.closeSlideshow() },
                    )
                }

                if (state.compareIds.isNotEmpty() && photoSource != null) {
                    CompareScreen(
                        ids = state.compareIds,
                        pool = state.visiblePhotos,
                        photoSource = photoSource!!,
                        images = viewModel.images,
                        onSetIds = viewModel::setCompareIds,
                        onRate = { id, stars -> viewModel.ratePhotos(listOf(id), stars) },
                        onFlag = { id, flag -> viewModel.flagPhotos(listOf(id), flag) },
                        onClose = viewModel::closeCompare,
                    )
                }

                val cropPhoto = viewModel.photoById(state.cropPhotoId)
                if (cropPhoto != null && photoSource != null) {
                    CropScreen(
                        photo = cropPhoto,
                        photoSource = photoSource!!,
                        images = viewModel.images,
                        onDone = { turn, crop -> viewModel.saveCrop(cropPhoto, turn, crop) },
                        onCancel = viewModel::closeCrop,
                    )
                }

                if (state.exportTargets.isNotEmpty()) {
                    ExportSheet(
                        count = state.exportTargets.size,
                        initial = state.prefs.export,
                        onExport = viewModel::export,
                        onDismiss = viewModel::dismissExport,
                    )
                }

                if (state.renameTargets.isNotEmpty()) {
                    RenameSheet(
                        count = state.renameTargets.size,
                        preview = viewModel::renamePlan,
                        onRename = viewModel::rename,
                        onDismiss = viewModel::dismissRename,
                    )
                }

                if (state.transferTargets.isNotEmpty()) {
                    TransferSheet(
                        count = state.transferTargets.size,
                        canMove = photoSource?.canEdit == true,
                        initialMove = state.transferMove,
                        recents = state.prefs.recentDestinations.map { it to viewModel.destinationLabel(it) },
                        onRecent = { uri, move -> viewModel.transferTo(Uri.parse(uri), move, persist = false) },
                        onPick = { move ->
                            transferMove = move
                            transferPicker.launch(null)
                        },
                        onDismiss = viewModel::dismissTransfer,
                    )
                }

                val metadataPhoto = viewModel.photoById(state.metadataPhotoId)
                if (metadataPhoto != null) {
                    MetadataSheet(
                        title = metadataPhoto.fileName,
                        load = { viewModel.allMetadata(metadataPhoto) },
                        onDismiss = viewModel::closeMetadata,
                    )
                }

                state.progress?.let { line ->
                    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.BottomCenter) {
                        Surface(
                            color = DarkroomColours.GraphiteRaised,
                            shape = RoundedCornerShape(8.dp),
                            modifier = Modifier.navigationBarsPadding().padding(bottom = 96.dp),
                        ) {
                            Text(line, color = DarkroomColours.PaperWhite, modifier = Modifier.padding(horizontal = 16.dp, vertical = 10.dp))
                        }
                    }
                }

                if (state.pendingDeleteTargets.isNotEmpty() && state.pendingMediaStoreDeleteUris == null) {
                    DeleteConfirmDialog(
                        count = state.pendingDeleteTargets.size,
                        singleFileName = state.pendingDeleteTargets.singleOrNull()?.fileName,
                        onConfirm = viewModel::confirmSafDelete,
                        onDismiss = viewModel::dismissDeleteDialog,
                    )
                }

                state.pendingConflicts?.let { conflicts ->
                    XmpConflictDialog(
                        conflicts = conflicts,
                        onResolve = viewModel::resolveXmpConflicts,
                        onDismiss = viewModel::dismissXmpDialogs,
                    )
                }

                state.xmpResult?.let { result ->
                    XmpResultDialog(
                        result = result,
                        onDismiss = viewModel::dismissXmpDialogs,
                    )
                }

                if (state.showAutoSendSheet) {
                    SendToAutoSheet(
                        photoCount = state.autoSendTargets.size,
                        rawBoyAutoInstalled = state.rawBoyAutoInstalled,
                        initialMode = AutoImportMode.fromRaw(state.prefs.lastAutoMode),
                        initialIncludeJpegs = state.prefs.includeJpegsInBatch,
                        onSend = viewModel::sendToRawBoyAuto,
                        onDismiss = viewModel::dismissAutoSendSheet,
                    )
                }

                if (state.showSettings) {
                    SettingsDialog(
                        prefs = state.prefs,
                        onStartupMode = viewModel::setStartupMode,
                        onPickDefaultFolder = { defaultFolderPicker.launch(picturesInitialUri) },
                        onGroupBySubfolders = viewModel::setGroupBySubfolders,
                        onAutoAdvance = viewModel::setAutoAdvance,
                        onWriteXmpBeforeSend = viewModel::setWriteXmpBeforeSend,
                        onShareRawOriginals = viewModel::setShareRawOriginals,
                        onIncludeJpegs = viewModel::setIncludeJpegsInBatch,
                        onEnableBin = viewModel::setEnableBin,
                        onCullVolumeKeys = viewModel::setCullVolumeKeys,
                        onThumbnailCacheMb = viewModel::setThumbnailCacheMb,
                        cacheBytes = viewModel::thumbnailCacheBytes,
                        onClearCache = viewModel::clearThumbnails,
                        onDismiss = viewModel::dismissSettings,
                    )
                }

                if (state.showHelp) {
                    val versionName = runCatching {
                        packageManager.getPackageInfo(packageName, 0).versionName ?: "0.1"
                    }.getOrDefault("0.1")
                    HelpDialog(
                        versionName = versionName,
                        onDismiss = viewModel::dismissHelp,
                    )
                }
            }
        }
    }

    /** Volume up = pick, volume down = reject while culling (Settings › Volume keys cull). */
    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        val code = event.keyCode
        if (code == KeyEvent.KEYCODE_VOLUME_UP || code == KeyEvent.KEYCODE_VOLUME_DOWN) {
            val s = viewModel.state.value
            val cull = s.cull
            if (cull != null && !cull.isFinished && s.prefs.cullVolumeKeys) {
                if (event.action == KeyEvent.ACTION_DOWN && event.repeatCount == 0) {
                    viewModel.requestCullDecision(
                        if (code == KeyEvent.KEYCODE_VOLUME_UP) CullDecision.PICK else CullDecision.REJECT,
                    )
                }
                return true // never change the volume while culling
            }
        }
        return super.dispatchKeyEvent(event)
    }
}

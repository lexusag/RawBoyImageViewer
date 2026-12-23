; What the installer adds to Tauri's own: RawBoy Viewer in File Explorer's "Open with" for photos, and in Settings > Default apps.
; All of it for the current user, all of it taken away again.
;
; Not `bundle.fileAssociations`: that makes an app the default for its types, and which app that is stays the user's choice.

!define PHOTO "RawBoyViewer.Photo"
!define EXE "$INSTDIR\${MAINBINARYNAME}.exe"
!define CAPABILITIES "${MANUPRODUCTKEY}\Capabilities"

; The Kit's photo types (PhotoFileType.ts; installer.test.ts compares them), without videos.
!macro FOR_EACH_TYPE DO
  !insertmacro ${DO} "3fr"
  !insertmacro ${DO} "arw"
  !insertmacro ${DO} "cr2"
  !insertmacro ${DO} "cr3"
  !insertmacro ${DO} "crw"
  !insertmacro ${DO} "dcr"
  !insertmacro ${DO} "dng"
  !insertmacro ${DO} "erf"
  !insertmacro ${DO} "fff"
  !insertmacro ${DO} "iiq"
  !insertmacro ${DO} "kdc"
  !insertmacro ${DO} "mos"
  !insertmacro ${DO} "mrw"
  !insertmacro ${DO} "nef"
  !insertmacro ${DO} "nrw"
  !insertmacro ${DO} "orf"
  !insertmacro ${DO} "pef"
  !insertmacro ${DO} "raf"
  !insertmacro ${DO} "raw"
  !insertmacro ${DO} "rw2"
  !insertmacro ${DO} "rwl"
  !insertmacro ${DO} "sr2"
  !insertmacro ${DO} "srf"
  !insertmacro ${DO} "srw"
  !insertmacro ${DO} "x3f"
  !insertmacro ${DO} "avif"
  !insertmacro ${DO} "heic"
  !insertmacro ${DO} "heif"
  !insertmacro ${DO} "jpeg"
  !insertmacro ${DO} "jpg"
  !insertmacro ${DO} "jxl"
  !insertmacro ${DO} "png"
  !insertmacro ${DO} "tif"
  !insertmacro ${DO} "tiff"
  !insertmacro ${DO} "webp"
!macroend

!macro OFFER_FOR TYPE
  WriteRegStr SHCTX "Software\Classes\.${TYPE}\OpenWithProgids" "${PHOTO}" ""
  WriteRegStr SHCTX "${CAPABILITIES}\FileAssociations" ".${TYPE}" "${PHOTO}"
!macroend

!macro WITHDRAW_FOR TYPE
  DeleteRegValue SHCTX "Software\Classes\.${TYPE}\OpenWithProgids" "${PHOTO}"
  DeleteRegKey /ifempty SHCTX "Software\Classes\.${TYPE}\OpenWithProgids"
  DeleteRegKey /ifempty SHCTX "Software\Classes\.${TYPE}"
!macroend

; File Explorer reads the associations again (SHCNE_ASSOCCHANGED).
!macro ASSOCIATIONS_CHANGED
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend

!macro NSIS_HOOK_POSTINSTALL
  WriteRegStr SHCTX "Software\Classes\${PHOTO}" "" "Photo"
  WriteRegStr SHCTX "Software\Classes\${PHOTO}\DefaultIcon" "" '"${EXE}",0'
  WriteRegStr SHCTX "Software\Classes\${PHOTO}\Application" "ApplicationName" "${PRODUCTNAME}"
  WriteRegStr SHCTX "Software\Classes\${PHOTO}\shell\open\command" "" '"${EXE}" "%1"'
  WriteRegStr SHCTX "${CAPABILITIES}" "ApplicationName" "${PRODUCTNAME}"
  WriteRegStr SHCTX "${CAPABILITIES}" "ApplicationDescription" "Views and culls photos"
  WriteRegStr SHCTX "Software\RegisteredApplications" "${PRODUCTNAME}" "${CAPABILITIES}"
  !insertmacro FOR_EACH_TYPE OFFER_FOR
  !insertmacro ASSOCIATIONS_CHANGED
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  !insertmacro FOR_EACH_TYPE WITHDRAW_FOR
  DeleteRegKey SHCTX "Software\Classes\${PHOTO}"
  DeleteRegValue SHCTX "Software\RegisteredApplications" "${PRODUCTNAME}"
  DeleteRegKey SHCTX "${CAPABILITIES}"
  !insertmacro ASSOCIATIONS_CHANGED
!macroend

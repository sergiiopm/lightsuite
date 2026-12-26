; Offers Slidelight in "Open with" and in Default apps, without taking any file type
; from the program that has it now. Tauri's own `fileAssociations` would take them.

!define SLIDELIGHT_EXE "$INSTDIR\${MAINBINARYNAME}.exe"
!define SLIDELIGHT_APP "Software\Classes\Applications\${MAINBINARYNAME}.exe"

!define SLIDELIGHT_KEY "Software\${PRODUCTNAME}"

; Every name comes from the product, so that the beta (beta.conf.json) and Slidelight can be
; installed at once without touching each other. The types are "Slidelight.Pptx" and "SlidelightBeta.Pptx".
!macro SLIDELIGHT_NAMES
  !ifndef SLIDELIGHT_ID
    !searchreplace SLIDELIGHT_ID "${PRODUCTNAME}" " " ""
    !searchparse /noerrors "${PRODUCTNAME}" " Beta" SLIDELIGHT_BETA
  !endif
!macroend

; Texts of the file types, in the language of the installer (1034 is Spanish).
!macro SLIDELIGHT_TYPE PROGID SPANISH ENGLISH
  ${If} $LANGUAGE == 1034
    WriteRegStr SHCTX "Software\Classes\${PROGID}" "" "${SPANISH}"
  ${Else}
    WriteRegStr SHCTX "Software\Classes\${PROGID}" "" "${ENGLISH}"
  ${EndIf}
  WriteRegStr SHCTX "Software\Classes\${PROGID}\DefaultIcon" "" "${SLIDELIGHT_EXE},0"
  WriteRegStr SHCTX "Software\Classes\${PROGID}\shell\open\command" "" '"${SLIDELIGHT_EXE}" "%1"'
!macroend

; When a new program offers itself for a type that nobody gave to one by hand, Windows asks which one to use the next time that a
; file is opened. It happens with `RegisteredApplications`, and with the `OpenWithProgids` or the `OpenWithList` of the type. The beta
; does none of the three, so what is there goes on opening its files. "Open with" has it in the whole list. What older
; betas wrote is taken out.
!macro SLIDELIGHT_EXTENSION EXTENSION PROGID
  DeleteRegValue SHCTX "Software\Classes\${EXTENSION}\OpenWithProgids" "${PROGID}"
  WriteRegStr SHCTX "${SLIDELIGHT_APP}\SupportedTypes" "${EXTENSION}" ""
  !ifndef SLIDELIGHT_BETA
    WriteRegStr SHCTX "${SLIDELIGHT_KEY}\Capabilities\FileAssociations" "${EXTENSION}" "${PROGID}"
  !endif
!macroend

!macro SLIDELIGHT_FORGET EXTENSION PROGID
  DeleteRegValue SHCTX "Software\Classes\${EXTENSION}\OpenWithProgids" "${PROGID}"
!macroend

; Explorer reads the list again (SHCNE_ASSOCCHANGED).
!macro SLIDELIGHT_REFRESH
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend

!macro NSIS_HOOK_POSTINSTALL
  !insertmacro SLIDELIGHT_NAMES
  WriteRegStr SHCTX "${SLIDELIGHT_APP}" "FriendlyAppName" "${PRODUCTNAME}"
  WriteRegStr SHCTX "${SLIDELIGHT_APP}\DefaultIcon" "" "${SLIDELIGHT_EXE},0"
  WriteRegStr SHCTX "${SLIDELIGHT_APP}\shell\open\command" "" '"${SLIDELIGHT_EXE}" "%1"'

  !insertmacro SLIDELIGHT_TYPE "${SLIDELIGHT_ID}.Pptx" "Presentación de PowerPoint" "PowerPoint presentation"
  !insertmacro SLIDELIGHT_EXTENSION ".pptx" "${SLIDELIGHT_ID}.Pptx"
  !insertmacro SLIDELIGHT_EXTENSION ".pptm" "${SLIDELIGHT_ID}.Pptx"
  !insertmacro SLIDELIGHT_EXTENSION ".ppsx" "${SLIDELIGHT_ID}.Pptx"
  !insertmacro SLIDELIGHT_EXTENSION ".potx" "${SLIDELIGHT_ID}.Pptx"

  !ifdef SLIDELIGHT_BETA
    DeleteRegValue SHCTX "Software\RegisteredApplications" "${PRODUCTNAME}"
    DeleteRegKey SHCTX "${SLIDELIGHT_KEY}\Capabilities"
  !else
    WriteRegStr SHCTX "${SLIDELIGHT_KEY}\Capabilities" "ApplicationName" "${PRODUCTNAME}"
    WriteRegStr SHCTX "${SLIDELIGHT_KEY}\Capabilities" "ApplicationDescription" "A light presentation editor"
    WriteRegStr SHCTX "${SLIDELIGHT_KEY}\Capabilities" "ApplicationIcon" "${SLIDELIGHT_EXE},0"
    WriteRegStr SHCTX "Software\RegisteredApplications" "${PRODUCTNAME}" "${SLIDELIGHT_KEY}\Capabilities"
  !endif
  !insertmacro SLIDELIGHT_REFRESH
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  !insertmacro SLIDELIGHT_NAMES
  !insertmacro SLIDELIGHT_FORGET ".pptx" "${SLIDELIGHT_ID}.Pptx"
  !insertmacro SLIDELIGHT_FORGET ".pptm" "${SLIDELIGHT_ID}.Pptx"
  !insertmacro SLIDELIGHT_FORGET ".ppsx" "${SLIDELIGHT_ID}.Pptx"
  !insertmacro SLIDELIGHT_FORGET ".potx" "${SLIDELIGHT_ID}.Pptx"
  DeleteRegKey SHCTX "Software\Classes\${SLIDELIGHT_ID}.Pptx"
  DeleteRegKey SHCTX "${SLIDELIGHT_APP}"
  DeleteRegValue SHCTX "Software\RegisteredApplications" "${PRODUCTNAME}"
  ; The installer keeps its own values under the same key.
  DeleteRegKey SHCTX "${SLIDELIGHT_KEY}\Capabilities"
  DeleteRegKey /ifempty SHCTX "${SLIDELIGHT_KEY}"
  !insertmacro SLIDELIGHT_REFRESH
!macroend

; Offers Prooflight in "Open with" and in Default apps, without taking any file type
; from the program that has it now. Tauri's own `fileAssociations` would take them.

!define PROOFLIGHT_EXE "$INSTDIR\${MAINBINARYNAME}.exe"
!define PROOFLIGHT_APP "Software\Classes\Applications\${MAINBINARYNAME}.exe"

!define PROOFLIGHT_KEY "Software\${PRODUCTNAME}"

; Every name comes from the product, so that the beta (beta.conf.json) and Prooflight can be
; installed at once without touching each other. The types are "Prooflight.Pdf" and "ProoflightBeta.Pdf".
!macro PROOFLIGHT_NAMES
  !ifndef PROOFLIGHT_ID
    !searchreplace PROOFLIGHT_ID "${PRODUCTNAME}" " " ""
    !searchparse /noerrors "${PRODUCTNAME}" " Beta" PROOFLIGHT_BETA
  !endif
!macroend

; Texts of the file types, in the language of the installer (1034 is Spanish).
!macro PROOFLIGHT_TYPE PROGID SPANISH ENGLISH
  ${If} $LANGUAGE == 1034
    WriteRegStr SHCTX "Software\Classes\${PROGID}" "" "${SPANISH}"
  ${Else}
    WriteRegStr SHCTX "Software\Classes\${PROGID}" "" "${ENGLISH}"
  ${EndIf}
  WriteRegStr SHCTX "Software\Classes\${PROGID}\DefaultIcon" "" "${PROOFLIGHT_EXE},0"
  WriteRegStr SHCTX "Software\Classes\${PROGID}\shell\open\command" "" '"${PROOFLIGHT_EXE}" "%1"'
!macroend

; When a new program offers itself for a type that nobody gave to one by hand, Windows asks which one to use the next time that a
; file is opened. It happens with `RegisteredApplications`, and with the `OpenWithProgids` or the `OpenWithList` of the type. The beta
; does none of the three, so what is there goes on opening its files. "Open with" has it in the whole list. What older
; betas wrote is taken out.
!macro PROOFLIGHT_EXTENSION EXTENSION PROGID
  DeleteRegValue SHCTX "Software\Classes\${EXTENSION}\OpenWithProgids" "${PROGID}"
  WriteRegStr SHCTX "${PROOFLIGHT_APP}\SupportedTypes" "${EXTENSION}" ""
  !ifndef PROOFLIGHT_BETA
    WriteRegStr SHCTX "${PROOFLIGHT_KEY}\Capabilities\FileAssociations" "${EXTENSION}" "${PROGID}"
  !endif
!macroend

!macro PROOFLIGHT_FORGET EXTENSION PROGID
  DeleteRegValue SHCTX "Software\Classes\${EXTENSION}\OpenWithProgids" "${PROGID}"
!macroend

; Explorer reads the list again (SHCNE_ASSOCCHANGED).
!macro PROOFLIGHT_REFRESH
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend

!macro NSIS_HOOK_POSTINSTALL
  !insertmacro PROOFLIGHT_NAMES
  WriteRegStr SHCTX "${PROOFLIGHT_APP}" "FriendlyAppName" "${PRODUCTNAME}"
  WriteRegStr SHCTX "${PROOFLIGHT_APP}\DefaultIcon" "" "${PROOFLIGHT_EXE},0"
  WriteRegStr SHCTX "${PROOFLIGHT_APP}\shell\open\command" "" '"${PROOFLIGHT_EXE}" "%1"'

  !insertmacro PROOFLIGHT_TYPE "${PROOFLIGHT_ID}.Pdf" "Documento PDF" "PDF document"
  !insertmacro PROOFLIGHT_EXTENSION ".pdf" "${PROOFLIGHT_ID}.Pdf"

  !ifdef PROOFLIGHT_BETA
    DeleteRegValue SHCTX "Software\RegisteredApplications" "${PRODUCTNAME}"
    DeleteRegKey SHCTX "${PROOFLIGHT_KEY}\Capabilities"
  !else
    WriteRegStr SHCTX "${PROOFLIGHT_KEY}\Capabilities" "ApplicationName" "${PRODUCTNAME}"
    WriteRegStr SHCTX "${PROOFLIGHT_KEY}\Capabilities" "ApplicationDescription" "A light PDF reader and editor"
    WriteRegStr SHCTX "${PROOFLIGHT_KEY}\Capabilities" "ApplicationIcon" "${PROOFLIGHT_EXE},0"
    WriteRegStr SHCTX "Software\RegisteredApplications" "${PRODUCTNAME}" "${PROOFLIGHT_KEY}\Capabilities"
  !endif
  !insertmacro PROOFLIGHT_REFRESH
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  !insertmacro PROOFLIGHT_NAMES
  !insertmacro PROOFLIGHT_FORGET ".pdf" "${PROOFLIGHT_ID}.Pdf"
  DeleteRegKey SHCTX "Software\Classes\${PROOFLIGHT_ID}.Pdf"
  DeleteRegKey SHCTX "${PROOFLIGHT_APP}"
  DeleteRegValue SHCTX "Software\RegisteredApplications" "${PRODUCTNAME}"
  ; The installer keeps its own values under the same key.
  DeleteRegKey SHCTX "${PROOFLIGHT_KEY}\Capabilities"
  DeleteRegKey /ifempty SHCTX "${PROOFLIGHT_KEY}"
  !insertmacro PROOFLIGHT_REFRESH
!macroend

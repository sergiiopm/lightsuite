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

; No program can make itself the default one: Windows leaves that to the person. By being in `RegisteredApplications`, it appears in
; Default apps, and the next time that a file of the type is opened Windows asks which one to use, with this one marked as new. A type
; whose program was chosen by hand goes on as it was. What the first betas wrote in `OpenWithProgids` is taken out.
!macro PROOFLIGHT_EXTENSION EXTENSION PROGID
  DeleteRegValue SHCTX "Software\Classes\${EXTENSION}\OpenWithProgids" "${PROGID}"
  WriteRegStr SHCTX "${PROOFLIGHT_APP}\SupportedTypes" "${EXTENSION}" ""
  WriteRegStr SHCTX "${PROOFLIGHT_KEY}\Capabilities\FileAssociations" "${EXTENSION}" "${PROGID}"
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

  WriteRegStr SHCTX "${PROOFLIGHT_KEY}\Capabilities" "ApplicationName" "${PRODUCTNAME}"
  WriteRegStr SHCTX "${PROOFLIGHT_KEY}\Capabilities" "ApplicationDescription" "A light PDF reader and editor"
  WriteRegStr SHCTX "${PROOFLIGHT_KEY}\Capabilities" "ApplicationIcon" "${PROOFLIGHT_EXE},0"
  WriteRegStr SHCTX "Software\RegisteredApplications" "${PRODUCTNAME}" "${PROOFLIGHT_KEY}\Capabilities"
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

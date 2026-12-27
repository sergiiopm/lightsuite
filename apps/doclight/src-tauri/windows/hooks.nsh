; Offers Doclight in "Open with" and in Default apps, without taking any file type
; from the program that has it now. Tauri's own `fileAssociations` would take them.

!define DOCLIGHT_EXE "$INSTDIR\${MAINBINARYNAME}.exe"
!define DOCLIGHT_APP "Software\Classes\Applications\${MAINBINARYNAME}.exe"

!define DOCLIGHT_KEY "Software\${PRODUCTNAME}"

; Every name comes from the product, so that the beta (beta.conf.json) and Doclight can be
; installed at once without touching each other. The types are "Doclight.Docx" and "DoclightBeta.Docx".
!macro DOCLIGHT_NAMES
  !ifndef DOCLIGHT_ID
    !searchreplace DOCLIGHT_ID "${PRODUCTNAME}" " " ""
  !endif
!macroend

; Texts of the file types, in the language of the installer (1034 is Spanish).
!macro DOCLIGHT_TYPE PROGID SPANISH ENGLISH
  ${If} $LANGUAGE == 1034
    WriteRegStr SHCTX "Software\Classes\${PROGID}" "" "${SPANISH}"
  ${Else}
    WriteRegStr SHCTX "Software\Classes\${PROGID}" "" "${ENGLISH}"
  ${EndIf}
  WriteRegStr SHCTX "Software\Classes\${PROGID}\DefaultIcon" "" "${DOCLIGHT_EXE},0"
  WriteRegStr SHCTX "Software\Classes\${PROGID}\shell\open\command" "" '"${DOCLIGHT_EXE}" "%1"'
!macroend

; No program can make itself the default one: Windows leaves that to the person. By being in `RegisteredApplications`, it appears in
; Default apps, and the next time that a file of the type is opened Windows asks which one to use, with this one marked as new. A type
; whose program was chosen by hand goes on as it was. What the first betas wrote in `OpenWithProgids` is taken out.
!macro DOCLIGHT_EXTENSION EXTENSION PROGID
  DeleteRegValue SHCTX "Software\Classes\${EXTENSION}\OpenWithProgids" "${PROGID}"
  WriteRegStr SHCTX "${DOCLIGHT_APP}\SupportedTypes" "${EXTENSION}" ""
  WriteRegStr SHCTX "${DOCLIGHT_KEY}\Capabilities\FileAssociations" "${EXTENSION}" "${PROGID}"
!macroend

!macro DOCLIGHT_FORGET EXTENSION PROGID
  DeleteRegValue SHCTX "Software\Classes\${EXTENSION}\OpenWithProgids" "${PROGID}"
  ; Written by versions before 0.3.
  DeleteRegKey SHCTX "Software\Classes\${EXTENSION}\OpenWithList\${MAINBINARYNAME}.exe"
!macroend

; Explorer reads the list again (SHCNE_ASSOCCHANGED).
!macro DOCLIGHT_REFRESH
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend

!macro NSIS_HOOK_POSTINSTALL
  !insertmacro DOCLIGHT_NAMES
  WriteRegStr SHCTX "${DOCLIGHT_APP}" "FriendlyAppName" "${PRODUCTNAME}"
  WriteRegStr SHCTX "${DOCLIGHT_APP}\DefaultIcon" "" "${DOCLIGHT_EXE},0"
  WriteRegStr SHCTX "${DOCLIGHT_APP}\shell\open\command" "" '"${DOCLIGHT_EXE}" "%1"'

  !insertmacro DOCLIGHT_TYPE "${DOCLIGHT_ID}.Docx" "Documento de Word" "Word document"
  !insertmacro DOCLIGHT_TYPE "${DOCLIGHT_ID}.Markdown" "Documento Markdown" "Markdown document"
  !insertmacro DOCLIGHT_TYPE "${DOCLIGHT_ID}.Txt" "Documento de texto" "Text document"
  !insertmacro DOCLIGHT_EXTENSION ".docx" "${DOCLIGHT_ID}.Docx"
  !insertmacro DOCLIGHT_EXTENSION ".docm" "${DOCLIGHT_ID}.Docx"
  !insertmacro DOCLIGHT_EXTENSION ".dotx" "${DOCLIGHT_ID}.Docx"
  !insertmacro DOCLIGHT_EXTENSION ".dotm" "${DOCLIGHT_ID}.Docx"
  !insertmacro DOCLIGHT_EXTENSION ".md" "${DOCLIGHT_ID}.Markdown"
  !insertmacro DOCLIGHT_EXTENSION ".markdown" "${DOCLIGHT_ID}.Markdown"
  !insertmacro DOCLIGHT_EXTENSION ".txt" "${DOCLIGHT_ID}.Txt"

  WriteRegStr SHCTX "${DOCLIGHT_KEY}\Capabilities" "ApplicationName" "${PRODUCTNAME}"
  WriteRegStr SHCTX "${DOCLIGHT_KEY}\Capabilities" "ApplicationDescription" "A light document editor"
  WriteRegStr SHCTX "${DOCLIGHT_KEY}\Capabilities" "ApplicationIcon" "${DOCLIGHT_EXE},0"
  WriteRegStr SHCTX "Software\RegisteredApplications" "${PRODUCTNAME}" "${DOCLIGHT_KEY}\Capabilities"
  !insertmacro DOCLIGHT_REFRESH
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  !insertmacro DOCLIGHT_NAMES
  !insertmacro DOCLIGHT_FORGET ".docx" "${DOCLIGHT_ID}.Docx"
  !insertmacro DOCLIGHT_FORGET ".docm" "${DOCLIGHT_ID}.Docx"
  !insertmacro DOCLIGHT_FORGET ".dotx" "${DOCLIGHT_ID}.Docx"
  !insertmacro DOCLIGHT_FORGET ".dotm" "${DOCLIGHT_ID}.Docx"
  !insertmacro DOCLIGHT_FORGET ".md" "${DOCLIGHT_ID}.Markdown"
  !insertmacro DOCLIGHT_FORGET ".markdown" "${DOCLIGHT_ID}.Markdown"
  !insertmacro DOCLIGHT_FORGET ".txt" "${DOCLIGHT_ID}.Txt"
  DeleteRegKey SHCTX "Software\Classes\${DOCLIGHT_ID}.Docx"
  DeleteRegKey SHCTX "Software\Classes\${DOCLIGHT_ID}.Markdown"
  DeleteRegKey SHCTX "Software\Classes\${DOCLIGHT_ID}.Txt"
  DeleteRegKey SHCTX "${DOCLIGHT_APP}"
  DeleteRegValue SHCTX "Software\RegisteredApplications" "${PRODUCTNAME}"
  ; The installer keeps its own values under the same key.
  DeleteRegKey SHCTX "${DOCLIGHT_KEY}\Capabilities"
  DeleteRegKey /ifempty SHCTX "${DOCLIGHT_KEY}"
  !insertmacro DOCLIGHT_REFRESH
!macroend

; Offers Doclight in "Open with" and in Default apps, without taking any file type
; from the program that has it now. Tauri's own `fileAssociations` would take them.

!define DOCLIGHT_EXE "$INSTDIR\${MAINBINARYNAME}.exe"
!define DOCLIGHT_APP "Software\Classes\Applications\${MAINBINARYNAME}.exe"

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

!macro DOCLIGHT_EXTENSION EXTENSION PROGID
  WriteRegStr SHCTX "Software\Classes\${EXTENSION}\OpenWithProgids" "${PROGID}" ""
  WriteRegStr SHCTX "${DOCLIGHT_APP}\SupportedTypes" "${EXTENSION}" ""
  WriteRegStr SHCTX "Software\Doclight\Capabilities\FileAssociations" "${EXTENSION}" "${PROGID}"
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
  WriteRegStr SHCTX "${DOCLIGHT_APP}" "FriendlyAppName" "Doclight"
  WriteRegStr SHCTX "${DOCLIGHT_APP}\DefaultIcon" "" "${DOCLIGHT_EXE},0"
  WriteRegStr SHCTX "${DOCLIGHT_APP}\shell\open\command" "" '"${DOCLIGHT_EXE}" "%1"'

  !insertmacro DOCLIGHT_TYPE "Doclight.Docx" "Documento de Word" "Word document"
  !insertmacro DOCLIGHT_TYPE "Doclight.Markdown" "Documento Markdown" "Markdown document"
  !insertmacro DOCLIGHT_TYPE "Doclight.Txt" "Documento de texto" "Text document"
  !insertmacro DOCLIGHT_EXTENSION ".docx" "Doclight.Docx"
  !insertmacro DOCLIGHT_EXTENSION ".docm" "Doclight.Docx"
  !insertmacro DOCLIGHT_EXTENSION ".dotx" "Doclight.Docx"
  !insertmacro DOCLIGHT_EXTENSION ".dotm" "Doclight.Docx"
  !insertmacro DOCLIGHT_EXTENSION ".md" "Doclight.Markdown"
  !insertmacro DOCLIGHT_EXTENSION ".markdown" "Doclight.Markdown"
  !insertmacro DOCLIGHT_EXTENSION ".txt" "Doclight.Txt"

  WriteRegStr SHCTX "Software\Doclight\Capabilities" "ApplicationName" "Doclight"
  WriteRegStr SHCTX "Software\Doclight\Capabilities" "ApplicationDescription" "A light document editor"
  WriteRegStr SHCTX "Software\Doclight\Capabilities" "ApplicationIcon" "${DOCLIGHT_EXE},0"
  WriteRegStr SHCTX "Software\RegisteredApplications" "Doclight" "Software\Doclight\Capabilities"
  !insertmacro DOCLIGHT_REFRESH
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  !insertmacro DOCLIGHT_FORGET ".docx" "Doclight.Docx"
  !insertmacro DOCLIGHT_FORGET ".docm" "Doclight.Docx"
  !insertmacro DOCLIGHT_FORGET ".dotx" "Doclight.Docx"
  !insertmacro DOCLIGHT_FORGET ".dotm" "Doclight.Docx"
  !insertmacro DOCLIGHT_FORGET ".md" "Doclight.Markdown"
  !insertmacro DOCLIGHT_FORGET ".markdown" "Doclight.Markdown"
  !insertmacro DOCLIGHT_FORGET ".txt" "Doclight.Txt"
  DeleteRegKey SHCTX "Software\Classes\Doclight.Docx"
  DeleteRegKey SHCTX "Software\Classes\Doclight.Markdown"
  DeleteRegKey SHCTX "Software\Classes\Doclight.Txt"
  DeleteRegKey SHCTX "${DOCLIGHT_APP}"
  DeleteRegValue SHCTX "Software\RegisteredApplications" "Doclight"
  DeleteRegKey SHCTX "Software\Doclight"
  !insertmacro DOCLIGHT_REFRESH
!macroend

; Offers Sheetlight in "Open with" and in Default apps. The file types are taken only by the
; `fileAssociations` of tauri.conf.json, which the beta does not have.

!define SHEETLIGHT_EXE "$INSTDIR\${MAINBINARYNAME}.exe"
!define SHEETLIGHT_APP "Software\Classes\Applications\${MAINBINARYNAME}.exe"

!define SHEETLIGHT_KEY "Software\${PRODUCTNAME}"

; Every name comes from the product, so that the beta (beta.conf.json) and Sheetlight can be
; installed at once without touching each other. The types are "Sheetlight.Xlsx" and "SheetlightBeta.Xlsx".
!macro SHEETLIGHT_NAMES
  !ifndef SHEETLIGHT_ID
    !searchreplace SHEETLIGHT_ID "${PRODUCTNAME}" " " ""
  !endif
!macroend

; Texts of the file types, in the language of the installer (1034 is Spanish).
!macro SHEETLIGHT_TYPE PROGID SPANISH ENGLISH
  ${If} $LANGUAGE == 1034
    WriteRegStr SHCTX "Software\Classes\${PROGID}" "" "${SPANISH}"
  ${Else}
    WriteRegStr SHCTX "Software\Classes\${PROGID}" "" "${ENGLISH}"
  ${EndIf}
  WriteRegStr SHCTX "Software\Classes\${PROGID}\DefaultIcon" "" "${SHEETLIGHT_EXE},0"
  WriteRegStr SHCTX "Software\Classes\${PROGID}\shell\open\command" "" '"${SHEETLIGHT_EXE}" "%1"'
!macroend

; No program can make itself the default one: Windows leaves that to the person. By being in `RegisteredApplications`, it appears in
; Default apps, and the next time that a file of the type is opened Windows asks which one to use, with this one marked as new. A type
; whose program was chosen by hand goes on as it was. What the first betas wrote in `OpenWithProgids` is taken out.
!macro SHEETLIGHT_EXTENSION EXTENSION PROGID
  DeleteRegValue SHCTX "Software\Classes\${EXTENSION}\OpenWithProgids" "${PROGID}"
  WriteRegStr SHCTX "${SHEETLIGHT_APP}\SupportedTypes" "${EXTENSION}" ""
  WriteRegStr SHCTX "${SHEETLIGHT_KEY}\Capabilities\FileAssociations" "${EXTENSION}" "${PROGID}"
!macroend

!macro SHEETLIGHT_FORGET EXTENSION PROGID
  DeleteRegValue SHCTX "Software\Classes\${EXTENSION}\OpenWithProgids" "${PROGID}"
  ; Written by 1.0.
  DeleteRegKey SHCTX "Software\Classes\${EXTENSION}\OpenWithList\${MAINBINARYNAME}.exe"
!macroend

; Explorer reads the list again (SHCNE_ASSOCCHANGED).
!macro SHEETLIGHT_REFRESH
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend

!macro NSIS_HOOK_POSTINSTALL
  !insertmacro SHEETLIGHT_NAMES
  WriteRegStr SHCTX "${SHEETLIGHT_APP}" "FriendlyAppName" "${PRODUCTNAME}"
  WriteRegStr SHCTX "${SHEETLIGHT_APP}\DefaultIcon" "" "${SHEETLIGHT_EXE},0"
  WriteRegStr SHCTX "${SHEETLIGHT_APP}\shell\open\command" "" '"${SHEETLIGHT_EXE}" "%1"'

  !insertmacro SHEETLIGHT_TYPE "${SHEETLIGHT_ID}.Xlsx" "Libro de Excel" "Excel Workbook"
  !insertmacro SHEETLIGHT_TYPE "${SHEETLIGHT_ID}.Xls" "Libro de Excel 97-2003" "Excel 97-2003 Workbook"
  !insertmacro SHEETLIGHT_TYPE "${SHEETLIGHT_ID}.Csv" "Archivo CSV" "CSV File"
  !insertmacro SHEETLIGHT_EXTENSION ".xlsx" "${SHEETLIGHT_ID}.Xlsx"
  !insertmacro SHEETLIGHT_EXTENSION ".xls" "${SHEETLIGHT_ID}.Xls"
  !insertmacro SHEETLIGHT_EXTENSION ".csv" "${SHEETLIGHT_ID}.Csv"

  WriteRegStr SHCTX "${SHEETLIGHT_KEY}\Capabilities" "ApplicationName" "${PRODUCTNAME}"
  WriteRegStr SHCTX "${SHEETLIGHT_KEY}\Capabilities" "ApplicationDescription" "A lightweight, fast local spreadsheet app"
  WriteRegStr SHCTX "${SHEETLIGHT_KEY}\Capabilities" "ApplicationIcon" "${SHEETLIGHT_EXE},0"
  WriteRegStr SHCTX "Software\RegisteredApplications" "${PRODUCTNAME}" "${SHEETLIGHT_KEY}\Capabilities"
  !insertmacro SHEETLIGHT_REFRESH
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  !insertmacro SHEETLIGHT_NAMES
  !insertmacro SHEETLIGHT_FORGET ".xlsx" "${SHEETLIGHT_ID}.Xlsx"
  !insertmacro SHEETLIGHT_FORGET ".xls" "${SHEETLIGHT_ID}.Xls"
  !insertmacro SHEETLIGHT_FORGET ".csv" "${SHEETLIGHT_ID}.Csv"
  DeleteRegKey SHCTX "Software\Classes\${SHEETLIGHT_ID}.Xlsx"
  DeleteRegKey SHCTX "Software\Classes\${SHEETLIGHT_ID}.Xls"
  DeleteRegKey SHCTX "Software\Classes\${SHEETLIGHT_ID}.Csv"
  DeleteRegKey SHCTX "${SHEETLIGHT_APP}"
  DeleteRegValue SHCTX "Software\RegisteredApplications" "${PRODUCTNAME}"
  ; The installer keeps its own values under the same key.
  DeleteRegKey SHCTX "${SHEETLIGHT_KEY}\Capabilities"
  DeleteRegKey /ifempty SHCTX "${SHEETLIGHT_KEY}"
  !insertmacro SHEETLIGHT_REFRESH
!macroend

; What the installer of Doclight does besides putting its files. It offers Doclight in "Open with" and in Default apps, without
; taking any file type from the program that has it now. Tauri's own `fileAssociations` would take them.
;
; Until 1.0 it was "Doclight Beta", and this one takes its place. What people see of the beta goes away: its folder, its shortcuts
; and its line in the list of programs. The names that nobody sees are still those of the beta, because of what hangs from them.
; From the identifier in `tauri.conf.json` hang the settings, the recent documents and the recovery copies, and from the names of
; the types, what somebody chose to open their files with, which no program can choose again for them.

!define DOCLIGHT_EXE "$INSTDIR\${MAINBINARYNAME}.exe"
!define DOCLIGHT_APP "Software\Classes\Applications\${MAINBINARYNAME}.exe"
!define DOCLIGHT_KEY "Software\${PRODUCTNAME}"
!define DOCLIGHT_ID "DoclightBeta"

!define BETA "Doclight Beta"
!define BETA_EXE "doclight-beta.exe"
!define BETA_LISTED "Software\Microsoft\Windows\CurrentVersion\Uninstall\${BETA}"
!define PINNED "$APPDATA\Microsoft\Internet Explorer\Quick Launch\User Pinned\TaskBar"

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
  ; 0.2 took the type for itself, and wrote down whose it was. Installed twice, it wrote its own name.
  ReadRegStr $R0 SHCTX "Software\Classes\${EXTENSION}" ""
  ${If} $R0 == "${PROGID}"
    ReadRegStr $R0 SHCTX "Software\Classes\${EXTENSION}" "${PROGID}_backup"
    ${If} $R0 == ""
    ${OrIf} $R0 == "${PROGID}"
      DeleteRegValue SHCTX "Software\Classes\${EXTENSION}" ""
    ${Else}
      WriteRegStr SHCTX "Software\Classes\${EXTENSION}" "" "$R0"
    ${EndIf}
  ${EndIf}
  DeleteRegValue SHCTX "Software\Classes\${EXTENSION}" "${PROGID}_backup"
!macroend

!macro DOCLIGHT_FORGET_TYPES ID
  !insertmacro DOCLIGHT_FORGET ".docx" "${ID}.Docx"
  !insertmacro DOCLIGHT_FORGET ".docm" "${ID}.Docx"
  !insertmacro DOCLIGHT_FORGET ".dotx" "${ID}.Docx"
  !insertmacro DOCLIGHT_FORGET ".dotm" "${ID}.Docx"
  !insertmacro DOCLIGHT_FORGET ".md" "${ID}.Markdown"
  !insertmacro DOCLIGHT_FORGET ".markdown" "${ID}.Markdown"
  !insertmacro DOCLIGHT_FORGET ".txt" "${ID}.Txt"
  DeleteRegKey SHCTX "Software\Classes\${ID}.Docx"
  DeleteRegKey SHCTX "Software\Classes\${ID}.Markdown"
  DeleteRegKey SHCTX "Software\Classes\${ID}.Txt"
!macroend

; Explorer reads the list again (SHCNE_ASSOCCHANGED).
!macro DOCLIGHT_REFRESH
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend

; A shortcut to the beta, whose folder is in $R1, or to this one, is written again for this one. $R2 says whether it was one of them.
; It can already open this one because the installer was cut just after changing it, or because it is of 0.2.
!macro DOCLIGHT_SHORTCUT SHORTCUT
  !insertmacro IsShortcutTarget "${SHORTCUT}" "$R1\${BETA_EXE}"
  Pop $R2
  ${If} $R2 <> 1
    !insertmacro IsShortcutTarget "${SHORTCUT}" "${DOCLIGHT_EXE}"
    Pop $R2
  ${EndIf}
  ${If} $R2 = 1
    CreateShortcut "${SHORTCUT}" "${DOCLIGHT_EXE}"
    !insertmacro SetLnkAppUserModelId "${SHORTCUT}"
  ${EndIf}
!macroend

; Where there was a shortcut there is one, with the new name. Renamed, it stays in its place of the desktop (SHCNE_RENAMEITEM).
!macro BETA_RENAME FOLDER
  !insertmacro DOCLIGHT_SHORTCUT "${FOLDER}\${BETA}.lnk"
  ${If} $R2 = 1
    ${If} ${FileExists} "${FOLDER}\${PRODUCTNAME}.lnk"
      Delete "${FOLDER}\${BETA}.lnk"
    ${Else}
      Rename "${FOLDER}\${BETA}.lnk" "${FOLDER}\${PRODUCTNAME}.lnk"
      System::Call 'shell32::SHChangeNotify(i 1, i 0x1005, w "${FOLDER}\${BETA}.lnk", w "${FOLDER}\${PRODUCTNAME}.lnk")'
    ${EndIf}
  ${EndIf}
!macroend

; It goes when all of this one is in its place. Its line in the list of programs is the last: while it is there Lightsuite runs this
; installer again, and it goes on from where it was. Its uninstaller goes before its exe, because it would take out the types.
!macro BETA_REMOVE
  ReadRegStr $R1 SHCTX "${BETA_LISTED}" "InstallLocation"
  ${If} $R1 != ""
    ; Written between quotes.
    StrCpy $R1 $R1 -1 1
    SetOutPath $INSTDIR
    !insertmacro BETA_RENAME "$SMPROGRAMS"
    !insertmacro BETA_RENAME "$DESKTOP"
    ; Windows knows what is pinned by its file, so it keeps the old name.
    !insertmacro DOCLIGHT_SHORTCUT "${PINNED}\${BETA}.lnk"
    DeleteRegValue SHCTX "Software\RegisteredApplications" "${BETA}"
    DeleteRegKey SHCTX "Software\Classes\Applications\${BETA_EXE}"
    DeleteRegKey SHCTX "Software\${BETA}"
    ; Somebody can have chosen the same folder for both.
    ${If} $R1 != $INSTDIR
      Delete "$R1\THIRD-PARTY-NOTICES.txt"
      Delete "$R1\uninstall.exe"
    ${EndIf}
    Delete "$R1\${BETA_EXE}"
    ${IfNot} ${FileExists} "$R1\${BETA_EXE}"
      RMDir "$R1"
      DeleteRegKey SHCTX "${BETA_LISTED}"
    ${EndIf}
  ${EndIf}
!macroend

; 0.2 had this same name, folder and exe, and its types go on opening with this one. Only its shortcuts are wrong: they say that
; the window is of another program, and the taskbar would show it apart.
!macro OLD_SHORTCUTS
  ReadRegStr $R2 SHCTX "Software\Classes\Doclight.Docx" ""
  ${If} $R2 != ""
    SetOutPath $INSTDIR
    !insertmacro DOCLIGHT_SHORTCUT "$SMPROGRAMS\${PRODUCTNAME}.lnk"
    !insertmacro DOCLIGHT_SHORTCUT "$DESKTOP\${PRODUCTNAME}.lnk"
    !insertmacro DOCLIGHT_SHORTCUT "${PINNED}\${PRODUCTNAME}.lnk"
  ${EndIf}
!macroend

!macro NSIS_HOOK_PREINSTALL
  !insertmacro CheckIfAppIsRunning "${BETA_EXE}" "${BETA}"
!macroend

!macro NSIS_HOOK_POSTINSTALL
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

  !insertmacro BETA_REMOVE
  !insertmacro OLD_SHORTCUTS
  !insertmacro DOCLIGHT_REFRESH
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  !insertmacro DOCLIGHT_FORGET_TYPES "${DOCLIGHT_ID}"
  ; Those of 0.2.
  !insertmacro DOCLIGHT_FORGET_TYPES "Doclight"
  DeleteRegKey SHCTX "${DOCLIGHT_APP}"
  DeleteRegValue SHCTX "Software\RegisteredApplications" "${PRODUCTNAME}"
  ; The installer keeps its own values under the same key.
  DeleteRegKey SHCTX "${DOCLIGHT_KEY}\Capabilities"
  DeleteRegKey /ifempty SHCTX "${DOCLIGHT_KEY}"
  !insertmacro DOCLIGHT_REFRESH
!macroend

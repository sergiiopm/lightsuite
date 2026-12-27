; What the installer of Lightsuite does besides putting its files. `src/background.rs` is what Windows starts.

!define LIGHTSUITE_RUN "Software\Microsoft\Windows\CurrentVersion\Run"
; Where Windows writes that the user turned it off in the list of what starts with the PC.
!define LIGHTSUITE_APPROVED "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run"
; What Windows starts once, the next time that the user comes in.
!define LIGHTSUITE_ONCE "Software\Microsoft\Windows\CurrentVersion\RunOnce"

; The apps that the one before carried have other names, and would stay there for ever. Only them, because the folder is the one
; that somebody chose, and can have an `apps` of theirs. Not before Lightsuite is closed, because whoever does not want to
; close it goes on with the one that they have.
!macro NSIS_HOOK_PREINSTALL
  !insertmacro CheckIfAppIsRunning "${MAINBINARYNAME}.exe" "${PRODUCTNAME}"
  ; From here to the end there is no whole Lightsuite, because the new exe is written over the one before. If the PC is turned off
  ; meanwhile, nobody else would put it right, so Windows runs this same installer again.
  ${If} ${FileExists} "$INSTDIR\${MAINBINARYNAME}.exe"
    WriteRegStr HKCU "${LIGHTSUITE_ONCE}" "${PRODUCTNAME}" '"$EXEPATH" /S /UPDATE /R /ARGS --background'
  ${EndIf}
  Delete "$INSTDIR\apps\* Beta_*_x64-setup.exe"
!macroend

; An update does not bring back what somebody took out by hand.
!macro NSIS_HOOK_POSTINSTALL
  ReadRegStr $R0 HKCU "${LIGHTSUITE_RUN}" "${PRODUCTNAME}"
  ${If} $UpdateMode <> 1
  ${OrIf} $R0 != ""
    WriteRegStr HKCU "${LIGHTSUITE_RUN}" "${PRODUCTNAME}" '"$INSTDIR\${MAINBINARYNAME}.exe" --background'
  ${EndIf}
  DeleteRegValue HKCU "${LIGHTSUITE_ONCE}" "${PRODUCTNAME}"
!macroend

; The template takes out the value of `Run`.
!macro NSIS_HOOK_POSTUNINSTALL
  ${If} $UpdateMode <> 1
    DeleteRegValue HKCU "${LIGHTSUITE_APPROVED}" "${PRODUCTNAME}"
    DeleteRegValue HKCU "${LIGHTSUITE_ONCE}" "${PRODUCTNAME}"
    RMDir /r "$LOCALAPPDATA\${BUNDLEID}\update"
  ${EndIf}
!macroend

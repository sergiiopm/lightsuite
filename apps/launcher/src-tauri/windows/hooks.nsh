; What the installer of Lightsuite does besides putting its files. `src/background.rs` is what Windows starts.

!define LIGHTSUITE_RUN "Software\Microsoft\Windows\CurrentVersion\Run"
; Where Windows writes that the user turned it off in the list of what starts with the PC.
!define LIGHTSUITE_APPROVED "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run"

; The apps that the one before carried have other names, and would stay there for ever. Only them, because the folder is the one
; that somebody chose, and can have an `apps` of theirs. Not before Lightsuite is closed, because whoever does not want to
; close it goes on with the one that they have.
!macro NSIS_HOOK_PREINSTALL
  !insertmacro CheckIfAppIsRunning "${MAINBINARYNAME}.exe" "${PRODUCTNAME}"
  Delete "$INSTDIR\apps\* Beta_*_x64-setup.exe"
!macroend

; An update does not bring back what somebody took out by hand.
!macro NSIS_HOOK_POSTINSTALL
  ReadRegStr $R0 HKCU "${LIGHTSUITE_RUN}" "${PRODUCTNAME}"
  ${If} $UpdateMode <> 1
  ${OrIf} $R0 != ""
    WriteRegStr HKCU "${LIGHTSUITE_RUN}" "${PRODUCTNAME}" '"$INSTDIR\${MAINBINARYNAME}.exe" --background'
  ${EndIf}
!macroend

; The template takes out the value of `Run`.
!macro NSIS_HOOK_POSTUNINSTALL
  ${If} $UpdateMode <> 1
    DeleteRegValue HKCU "${LIGHTSUITE_APPROVED}" "${PRODUCTNAME}"
    RMDir /r "$LOCALAPPDATA\${BUNDLEID}\update"
  ${EndIf}
!macroend

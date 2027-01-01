; Aster's additions to Tauri's installer (tauri.conf.json › bundle › windows › nsis).
;
; PC sensors add-on: PawnIO (a signed driver from pawnio.eu, downloaded and
; checked only when someone chooses the add-on) and Aster's sensor helper
; (aster-sensors.exe, src-tauri/helper), a small service that reads the CPU
; through PawnIO so Aster itself never runs as administrator.
;
; After a fresh install (not an update, not a passive or silent one), offer the
; add-on. "aster-sensors.exe --setup" fetches and installs PawnIO if it's missing, copies the
; helper to Program Files and starts its service; Windows asks for permission
; once. Without internet Aster still installs, and a note says where to add it later.
; It can be added or removed any time in Settings › PC stats.
;
; Uninstalling Aster removes the helper's service (PawnIO stays: other apps may
; use it; Windows' Apps settings remove it).
;
; Phone link (1.7): Aster Link (aster-link.exe, src-tauri/link), the small program that lets
; a phone on the home network show Aster. It's the only part of Aster that listens beyond the
; PC, so it's optional and off: the installer always carries it as link\aster-link.exe.pkg (a
; name Windows won't run), and only copies it into Aster's local data folder (link\aster-link.exe)
; when someone chooses it, here after a fresh install (the answer defaults to No) or later in
; Settings › Shortcuts and devices › Phone link. Updates never add it; Aster refreshes the copy at start-up only
; where it's already there. Installing never turns it on: only the switch in Settings does.
; Uninstalling removes it, and its firewall rule if one is there (Windows asks first).
;
; Since 1.5.2 Aster keeps its data in folders named Aster-player (src-tauri/src/appdirs.rs)
; rather than the app's id, so "Delete the application data" on uninstall removes those
; too. Only the everyday Aster: a test build (Aster Sunrise) never touches them.

; The installer's first page says that Aster is feature complete (2.3.1). Tauri's installer adds
; that page after it includes this file, and an update doesn't show it.
!define MUI_WELCOMEPAGE_TEXT "Setup will guide you through installing Aster.$\r$\n$\r$\nAster is feature complete and in maintenance mode. It still gets security updates, bug fixes and general maintenance, but these arrive eventually, not immediately.$\r$\n$\r$\nNo new features are planned. One could be added if enough people ask for it on Aster's GitHub page.$\r$\n$\r$\nClick Next to continue."

; Aster Link's folder, into $R9: in Aster-player for the everyday Aster, under the id for a
; test build. A macro, because BUNDLEID is only defined after this file is included.
!macro ASTER_LINK_DIR
  SetShellVarContext current
  !if "${BUNDLEID}" == "com.ambientplayer.app"
    StrCpy $R9 "$LOCALAPPDATA\Aster-player\link"
  !else
    StrCpy $R9 "$LOCALAPPDATA\${BUNDLEID}\link"
  !endif
!macroend

; An update starts this installer while the old Aster is still closing. Tauri's own check
; comes right after this, and gives up at once ("Failed to kill Aster") if Aster is still
; there. So wait, up to 10 seconds, until its file is free: Windows doesn't let anyone
; write to a program that is running. Opening it to append changes nothing in it.
!macro NSIS_HOOK_PREINSTALL
  ${If} $UpdateMode = 1
  ${AndIf} ${FileExists} "$INSTDIR\${MAINBINARYNAME}.exe"
    Push $0
    Push $1
    StrCpy $1 0
    ${Do}
      ClearErrors
      FileOpen $0 "$INSTDIR\${MAINBINARYNAME}.exe" a
      ${IfNot} ${Errors}
        FileClose $0
        Sleep 300 ; the last of the old Aster leaves Windows' list of programs
        ${ExitDo}
      ${EndIf}
      Sleep 250
      IntOp $1 $1 + 1
    ${LoopUntil} $1 >= 40
    ClearErrors
    Pop $1
    Pop $0
  ${EndIf}
!macroend

!macro NSIS_HOOK_POSTINSTALL
  ; Up to 1.8.4 Aster carried PawnIO's setup. An update doesn't remove old files by itself.
  Delete "$INSTDIR\pawnio\PawnIO_setup.exe"
  ${If} $UpdateMode <> 1
  ${AndIf} $PassiveMode <> 1
  ${AndIfNot} ${Silent}
    SetRegView 64
    ClearErrors
    ReadRegStr $0 HKLM "SYSTEM\CurrentControlSet\Services\AsterSensors" "ImagePath"
    SetRegView lastused
    ${If} ${Errors}
    ${AndIf} ${FileExists} "$INSTDIR\aster-sensors.exe"
      MessageBox MB_YESNO|MB_ICONQUESTION "Add the PC sensors add-on?$\r$\n$\r$\nIt lets Aster show your CPU's temperature and power on PC stats and in the dashboard. It's PawnIO, a small signed driver from pawnio.eu (a download of about 3 MB), and a small Aster service that only reads the sensors. Windows will ask for permission.$\r$\n$\r$\nYou can add or remove it any time in Settings › PC stats." /SD IDNO IDNO aster_no_sensors
        ExecShellWait "runas" "$INSTDIR\aster-sensors.exe" "--setup" SW_HIDE
        ClearErrors
        ReadRegStr $0 HKLM "SYSTEM\CurrentControlSet\Services\AsterSensors" "ImagePath"
        ${If} ${Errors}
          MessageBox MB_OK|MB_ICONINFORMATION "The PC sensors add-on wasn't added. Everything else is ready.$\r$\n$\r$\nYou can add it any time in Settings › PC stats. It needs the internet once."
        ${EndIf}
      aster_no_sensors:
    ${EndIf}
    ; The phone link: the same warning Settings shows, and No unless you choose Yes.
    ; Not asked where it's already installed: Settings is where to remove it.
    !insertmacro ASTER_LINK_DIR
    ${If} ${FileExists} "$INSTDIR\link\aster-link.exe.pkg"
    ${AndIfNot} ${FileExists} "$R9\aster-link.exe"
      MessageBox MB_YESNO|MB_ICONEXCLAMATION|MB_DEFBUTTON2 "Add the phone link (Aster Link)?$\r$\n$\r$\nIt lets Aster show on your phone over your home Wi-Fi. It stays off until you switch it on in Settings › Shortcuts and devices › Phone link.$\r$\n$\r$\nTurning this on lets data leave Aster to devices on your home network, which carries a security risk.$\r$\n$\r$\nYou use it at your own risk: Aster and its developer are not liable for anything that happens through its use.$\r$\n$\r$\nChoose Yes only if you understand the risk." /SD IDNO IDNO aster_no_link
        CreateDirectory "$R9"
        CopyFiles /SILENT "$INSTDIR\link\aster-link.exe.pkg" "$R9\aster-link.exe"
        FileOpen $0 "$R9\installed.json" w
        FileWrite $0 '{"by":"installer"}'
        FileClose $0
      aster_no_link:
    ${EndIf}
  ${EndIf}
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  ${If} $UpdateMode <> 1
  ${AndIfNot} ${Silent}
    SetRegView 64
    ClearErrors
    ReadRegStr $0 HKLM "SYSTEM\CurrentControlSet\Services\AsterSensors" "ImagePath"
    SetRegView lastused
    ${IfNot} ${Errors}
    ${AndIf} ${FileExists} "$INSTDIR\aster-sensors.exe"
      ExecShellWait "runas" "$INSTDIR\aster-sensors.exe" "--remove" SW_HIDE
    ${EndIf}
    ; The phone link: its firewall rule (only asks Windows if the rule is there), then the program.
    !insertmacro ASTER_LINK_DIR
    ${If} ${FileExists} "$R9\aster-link.exe"
      nsExec::Exec '"$SYSDIR\netsh.exe" advfirewall firewall show rule name="${PRODUCTNAME} Link"'
      Pop $0
      ${If} $0 == 0
        ExecShellWait "runas" "$SYSDIR\netsh.exe" 'advfirewall firewall delete rule name="${PRODUCTNAME} Link"' SW_HIDE
      ${EndIf}
      RmDir /r "$R9"
    ${EndIf}
  ${EndIf}
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  !if "${BUNDLEID}" == "com.ambientplayer.app"
    ${If} $DeleteAppDataCheckboxState = 1
    ${AndIf} $UpdateMode <> 1
      SetShellVarContext current
      RmDir /r "$APPDATA\Aster-player"
      RmDir /r "$LOCALAPPDATA\Aster-player"
    ${EndIf}
  !endif
!macroend

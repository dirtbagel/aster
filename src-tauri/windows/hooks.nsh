; Aster's additions to Tauri's installer (tauri.conf.json › bundle › windows › nsis).
;
; PC sensors add-on: PawnIO (a signed driver from pawnio.eu, its setup
; redistributed unmodified in pawnio\) and Aster's sensor helper
; (aster-sensors.exe, src-tauri/helper), a small service that reads the CPU
; through PawnIO so Aster itself never runs as administrator.
;
; After a fresh install (not an update, not a passive or silent one), offer the
; add-on. "aster-sensors.exe --setup" installs PawnIO if it's missing, copies the
; helper to Program Files and starts its service; Windows asks for permission
; once. It can be added or removed later in Settings › PC stats.
;
; Uninstalling Aster removes the helper's service (PawnIO stays: other apps may
; use it; Windows' Apps settings remove it).
;
; Since 1.5.2 Aster keeps its data in folders named Aster-player (src-tauri/src/appdirs.rs)
; rather than the app's id, so "Delete the application data" on uninstall removes those
; too. Only the everyday Aster: a test build (Aster Sunrise) never touches them.

!macro NSIS_HOOK_POSTINSTALL
  ${If} $UpdateMode <> 1
  ${AndIf} $PassiveMode <> 1
  ${AndIfNot} ${Silent}
    SetRegView 64
    ClearErrors
    ReadRegStr $0 HKLM "SYSTEM\CurrentControlSet\Services\AsterSensors" "ImagePath"
    SetRegView lastused
    ${If} ${Errors}
    ${AndIf} ${FileExists} "$INSTDIR\aster-sensors.exe"
    ${AndIf} ${FileExists} "$INSTDIR\pawnio\PawnIO_setup.exe"
      MessageBox MB_YESNO|MB_ICONQUESTION "Add the PC sensors add-on?$\r$\n$\r$\nIt lets Aster show your CPU's temperature and power on PC stats and in the dashboard. It's PawnIO, a small signed driver from pawnio.eu (about 3 MB), and a small Aster service that only reads the sensors. Windows will ask for permission.$\r$\n$\r$\nYou can add or remove it any time in Settings › PC stats." /SD IDNO IDNO aster_no_sensors
        ExecShellWait "runas" "$INSTDIR\aster-sensors.exe" "--setup" SW_HIDE
      aster_no_sensors:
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

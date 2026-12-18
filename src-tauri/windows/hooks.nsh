; Aster's additions to Tauri's installer (tauri.conf.json › bundle › windows › nsis).
;
; PC sensors add-on: after a fresh install (not an update, not a passive or silent
; one), offer PawnIO, the signed driver Aster reads CPU temperature and power
; through. Its own setup (pawnio/PawnIO_setup.exe, redistributed unmodified from
; pawnio.eu) asks Windows for permission, since a driver needs an administrator.
; It can be added or removed later in Settings › PC stats.

!macro NSIS_HOOK_POSTINSTALL
  ${If} $UpdateMode <> 1
  ${AndIf} $PassiveMode <> 1
  ${AndIfNot} ${Silent}
    SetRegView 64
    ClearErrors
    ReadRegStr $0 HKLM "SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\PawnIO" "InstallLocation"
    SetRegView lastused
    ${If} ${Errors}
    ${AndIf} ${FileExists} "$INSTDIR\pawnio\PawnIO_setup.exe"
      MessageBox MB_YESNO|MB_ICONQUESTION "Add the PC sensors add-on?$\r$\n$\r$\nIt lets Aster show your CPU's temperature and power on PC stats and in the dashboard. It's PawnIO, a small signed driver from pawnio.eu (about 3 MB), and Windows will ask for permission.$\r$\n$\r$\nYou can add or remove it any time in Settings › PC stats." /SD IDNO IDNO aster_no_sensors
        ExecShellWait "runas" "$INSTDIR\pawnio\PawnIO_setup.exe" "-install -silent" SW_HIDE
      aster_no_sensors:
    ${EndIf}
  ${EndIf}
!macroend

!macro customHeader
  ; Writing the uninstaller (or any install file) must never continue after a
  ; file error: the user must not see "installation complete" for a broken
  ; install. NSIS' "ignore" option is disabled for every file write.
  AllowSkipFiles off
!macroend

; Update the status line of the standard NSIS install page. In the MUI2 instfiles
; page control 1038 is the visible "please wait / 正在安装，请等候" static text
; (control 1006 is an empty placeholder there, so updating it is invisible).
!macro dgSetStatus TEXT
  Push $0
  GetDlgItem $0 $HWNDPARENT 1038
  ${If} $0 != 0
    SendMessage $0 0x000C 0 "STR:${TEXT}"
  ${EndIf}
  Pop $0
!macroend

!macro customCheckAppRunning
  ; Only ask windows belonging to this installation to close. Electron shuts
  ; down its renderer children and closes SQLite in its normal quit handler.
  System::Call 'kernel32::SetEnvironmentVariableW(w "DG_INSTALL_APP", w "$INSTDIR\${APP_EXECUTABLE_FILENAME}")'
  ; Diagnostic trace (small, overwritten per install) to explain silent installs.
  ClearErrors
  FileOpen $R8 "$TEMP\dg-install-trace.log" w
  ${If} $R8 != 0
    FileWrite $R8 "target=$INSTDIR\${APP_EXECUTABLE_FILENAME}$\r$\n"
  ${EndIf}
  ; WMI is used on purpose: the installer is a 32-bit process, and in 32-bit
  ; Windows PowerShell Get-Process returns an empty .Path for 64-bit processes,
  ; which used to make this check silently succeed without closing the app.
  nsExec::ExecToStack /TIMEOUT=30000 `"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -Command "try { $$ErrorActionPreference = 'Stop'; $$target = $$env:DG_INSTALL_APP; $$name = [IO.Path]::GetFileNameWithoutExtension($$target) + '.exe'; $$procs = @(Get-CimInstance Win32_Process | Where-Object { $$_.Name -eq $$name -and $$_.ExecutablePath -eq $$target }); foreach ($$p in $$procs) { $$gp = Get-Process -Id $$p.ProcessId -ErrorAction SilentlyContinue; if ($$gp -ne $$null -and $$gp.MainWindowHandle -ne 0) { [void]$$gp.CloseMainWindow() } }; $$limit = [DateTime]::UtcNow.AddSeconds(15); while (@(Get-CimInstance Win32_Process | Where-Object { $$_.Name -eq $$name -and $$_.ExecutablePath -eq $$target }).Count -gt 0) { if ([DateTime]::UtcNow -gt $$limit) { exit 2 }; Start-Sleep -Milliseconds 250 }; exit 0 } catch { exit 3 }"`
  Pop $0
  Pop $1
  ${If} $R8 != 0
    FileWrite $R8 "app-check-exit=$0 output=$1$\r$\n"
    FileClose $R8
  ${EndIf}
  ${If} $0 != 0
    MessageBox MB_OK|MB_ICONSTOP "无法确认目标应用已经退出，请关闭 $INSTDIR 中的 dayGLANCE Next 后重试。" /SD IDOK
    SetErrorLevel 2
    Quit
  ${EndIf}
  !ifndef BUILD_UNINSTALLER
    SetDetailsPrint both
    !insertmacro dgSetStatus "正在检查安装目录…"
    DetailPrint "正在检查安装目录与已有卸载程序…"
    ClearErrors
    CreateDirectory "$INSTDIR"
    GetTempFileName $0 "$INSTDIR"
    IfErrors dg_write_failed
    Delete "$0"
    IfErrors dg_write_failed
    IfFileExists "$INSTDIR\${UNINSTALL_FILENAME}" 0 dg_checked
    System::Call 'kernel32::CreateFileW(w "$INSTDIR\${UNINSTALL_FILENAME}", i 0x40010000, i 0, p 0, i 3, i 0, p 0) p.r0'
    StrCmp $0 -1 dg_write_failed
    System::Call 'kernel32::CloseHandle(p r0)'
    Goto dg_checked
    dg_write_failed:
    MessageBox MB_OK|MB_ICONSTOP "无法写入安装目录或替换卸载程序。请检查 $INSTDIR 的占用及当前用户权限，再重新安装。" /SD IDOK
    SetErrorLevel 5
    Quit
    dg_checked:

    ; Progressive status: the percentage is computed from bytes that are really
    ; written (see scripts/installer-progress.ps1). If the reporter cannot run,
    ; the phase text below still describes what the installer is doing.
    !ifdef ESTIMATED_SIZE
      ${IfNot} ${Silent}
        IntOp $R1 ${ESTIMATED_SIZE} / 1024
        DetailPrint "正在安装应用文件（解压后约 $R1 MB，进度来自实际写入字节）…"
        !insertmacro dgSetStatus "正在安装应用文件…"
        File /oname=$PLUGINSDIR\dg-progress.ps1 "${PROJECT_DIR}\build\installer\dg-progress.ps1"
        System::Call 'kernel32::GetCurrentProcessId() i .r0'
        Exec '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File "$PLUGINSDIR\dg-progress.ps1" -InstallerPid $0 -InstallDir "$INSTDIR" -PluginDir "$PLUGINSDIR" -ExpectedKB ${ESTIMATED_SIZE}'
      ${EndIf}
    !else
      !insertmacro dgSetStatus "正在安装应用文件…"
    !endif
    ; Reveal the real phase log on the install page (the standard "显示细节" toggle).
    ${IfNot} ${Silent}
      GetDlgItem $0 $HWNDPARENT 1027
      ${If} $0 != 0
        SendMessage $0 0x00F5 0 0
      ${EndIf}
    ${EndIf}
  !endif
!macroend

!macro customInstall
  !ifndef BUILD_UNINSTALLER
    DetailPrint "正在完成安装并注册应用信息…"
    !insertmacro dgSetStatus "正在完成安装并创建快捷方式…"
    FileOpen $0 "$PLUGINSDIR\dg-progress-stop" w
    FileClose $0
  !endif
!macroend

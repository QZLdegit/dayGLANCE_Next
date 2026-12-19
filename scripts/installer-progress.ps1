# Real installer progress reporter for the dayGLANCE Next NSIS installer.
# Started by scripts/installer.nsh (interactive installs only). It measures the
# bytes actually written to the NSIS extraction folder and the installation
# folder and prints the measured ratio in the installer's status line. When the
# ratio cannot be measured the installer itself only shows the current phase.
param(
  [Parameter(Mandatory=$true)][int]$InstallerPid,
  [Parameter(Mandatory=$true)][string]$InstallDir,
  [Parameter(Mandatory=$true)][string]$PluginDir,
  [Parameter(Mandatory=$true)][int]$ExpectedKB
)
$ErrorActionPreference = 'SilentlyContinue'
$ProgressPreference = 'SilentlyContinue'
$logFile = Join-Path $env:TEMP 'dg-installer-progress.log'
function Write-DgLog([string]$message) {
  try {
    Add-Content -LiteralPath $logFile -Value ((Get-Date).ToString('HH:mm:ss.fff') + ' ' + $message) -Encoding UTF8
  } catch { }
}
try { Remove-Item -LiteralPath $logFile -Force -ErrorAction SilentlyContinue } catch { }
Write-DgLog ("start pid=" + $InstallerPid + " install=" + $InstallDir + " plugin=" + $PluginDir + " expectedKB=" + $ExpectedKB)

Add-Type -TypeDefinition @"
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class DgWin32 {
  public delegate bool EnumProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool EnumChildWindows(IntPtr parent, EnumProc cb, IntPtr lParam);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr hWnd, StringBuilder text, int count);
  [DllImport("user32.dll")] public static extern IntPtr GetDlgItem(IntPtr hWnd, int id);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern bool SetWindowText(IntPtr hWnd, string text);
  [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr hWnd);
  public static string ClassOf(IntPtr hWnd) {
    StringBuilder sb = new StringBuilder(128);
    GetClassName(hWnd, sb, sb.Capacity);
    return sb.ToString();
  }
}
"@
Write-DgLog 'add-type ok'

$expected = [double]$ExpectedKB * 1024
$stopFile = Join-Path $PluginDir 'dg-progress-stop'

function Find-StatusControl {
  $script:found = [IntPtr]::Zero
  $script:dialogs = @()
  $callback = [DgWin32+EnumProc]{
    param($hwnd, $lparam)
    $owner = 0
    [void][DgWin32]::GetWindowThreadProcessId($hwnd, [ref]$owner)
    if ($owner -eq $InstallerPid -and [DgWin32]::ClassOf($hwnd) -eq '#32770') {
      $script:dialogs += $hwnd
    }
    return $true
  }
  [void][DgWin32]::EnumWindows($callback, [IntPtr]::Zero)
  foreach ($dialog in $script:dialogs) {
    # MUI2 install page: 1038 is the visible status text, 1006 is an empty placeholder.
    $direct = [DgWin32]::GetDlgItem($dialog, 1038)
    if ($direct -ne [IntPtr]::Zero) { return $direct }
    $childCallback = [DgWin32+EnumProc]{
      param($hwnd, $lparam)
      if ([DgWin32]::ClassOf($hwnd) -eq '#32770') {
        $candidate = [DgWin32]::GetDlgItem($hwnd, 1038)
        if ($candidate -ne [IntPtr]::Zero) {
          $script:found = $candidate
          return $false
        }
      }
      return $true
    }
    [void][DgWin32]::EnumChildWindows($dialog, $childCallback, [IntPtr]::Zero)
    if ($script:found -ne [IntPtr]::Zero) { break }
    $fallback = [DgWin32]::GetDlgItem($dialog, 1006)
    if ($fallback -ne [IntPtr]::Zero) { $script:found = $fallback; break }
  }
  return $script:found
}

function Folder-Bytes([string]$path) {
  if (-not (Test-Path -LiteralPath $path)) { return [double]0 }
  $sum = (Get-ChildItem -LiteralPath $path -Recurse -File -Force -ErrorAction SilentlyContinue |
    Measure-Object -Property Length -Sum).Sum
  if ($null -eq $sum) { return [double]0 }
  return [double]$sum
}

function Format-MB([double]$bytes) { return ('{0:N1}' -f ($bytes / 1MB)) }

$status = Find-StatusControl
Write-DgLog ("status hwnd=" + $status)
$lastText = ''
$deadline = (Get-Date).AddMinutes(15)
$uninstaller = Join-Path $InstallDir 'Uninstall dayGLANCE Next.exe'
$searches = 0

while ((Get-Date) -lt $deadline) {
  if (Test-Path -LiteralPath $stopFile) { break }
  if ($status -eq [IntPtr]::Zero -or -not [DgWin32]::IsWindow($status)) {
    $status = Find-StatusControl
    if ($status -eq [IntPtr]::Zero) {
      $searches++
      if ($searches -gt 40) { break }
      Start-Sleep -Milliseconds 400
      continue
    }
  }
  $installed = Folder-Bytes $InstallDir
  $extracted = Folder-Bytes (Join-Path $PluginDir '7z-out')

  if (Test-Path -LiteralPath $uninstaller) {
    $text = ('正在完成安装并注册应用…（已写入 {0} MB）' -f (Format-MB $installed))
  } elseif ($expected -le 0) {
    $text = '正在安装应用文件…'
  } elseif ($extracted -le 0) {
    # Upgrade first removes the previous installation, a fresh install goes straight
    # to unpacking the embedded archive; bytes written are not measurable yet.
    $text = '正在准备安装（关闭旧版本并解压应用文件）…'
  } elseif ($extracted -lt ($expected * 0.985)) {
    $percent = [int][Math]::Min(99, [Math]::Round($extracted / $expected * 100))
    $text = ('正在解压应用文件 {0}%（{1} / 约 {2} MB）' -f $percent, (Format-MB $extracted), (Format-MB $expected))
  } else {
    $percent = [int][Math]::Min(99, [Math]::Round($installed / $expected * 100))
    $text = ('正在写入安装目录 {0}%（{1} / 约 {2} MB）' -f $percent, (Format-MB $installed), (Format-MB $expected))
  }

  if ($text -ne $lastText) {
    [void][DgWin32]::SetWindowText($status, $text)
    Write-DgLog ("text: " + $text)
    $lastText = $text
  }
  if (Test-Path -LiteralPath $uninstaller) { break }
  Start-Sleep -Milliseconds 400
}
Write-DgLog ('done status hwnd=' + $status)
[void][DgWin32]::SetWindowText($status, '正在完成安装并创建快捷方式…')

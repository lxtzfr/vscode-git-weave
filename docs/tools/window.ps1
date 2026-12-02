# The screenshot driver's hands on the VS Code window (driver/extension.js): its main process' biggest visible window.
#   window.ps1 -ProcessId <pid> -Action resize -Width 1600 -Height 1000
#   window.ps1 -ProcessId <pid> -Action click -X 900 -Y 120 [-Modifier shift|ctrl]   (pixels from the window's top left)
#   window.ps1 -ProcessId <pid> -Action drag -X 1125 -Y 400 -ToX 960 -ToY 400
#   window.ps1 -ProcessId <pid> -Action capture -Out a.png [-Crop "x,y,w,h"]
param(
  [Parameter(Mandatory)][int]$ProcessId,
  [Parameter(Mandatory)][ValidateSet('resize', 'click', 'drag', 'capture')][string]$Action,
  [int]$Width = 1600,
  [int]$Height = 1000,
  [int]$X,
  [int]$Y,
  [int]$ToX,
  [int]$ToY,
  [ValidateSet('', 'shift', 'ctrl')][string]$Modifier = '',
  [string]$Out,
  [string]$Crop
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
Add-Type @'
using System;
using System.Runtime.InteropServices;
using System.Collections.Generic;
public static class Win {
  public delegate bool EnumProc(IntPtr h, IntPtr p);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc f, IntPtr p);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int w, int hh, uint flags);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int cmd);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, int x, int y, uint d, IntPtr e);
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint f, IntPtr e);
  [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr h, IntPtr dc, uint flags);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr h, int attr, out RECT r, int size);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  public static IntPtr Find(uint pid) {
    IntPtr best = IntPtr.Zero; long area = 0;
    EnumWindows((h, p) => {
      uint owner; GetWindowThreadProcessId(h, out owner);
      RECT r;
      if (owner == pid && IsWindowVisible(h) && GetWindowRect(h, out r)) {
        long a = (long)(r.Right - r.Left) * (r.Bottom - r.Top);
        if (a > area) { area = a; best = h; }
      }
      return true;
    }, IntPtr.Zero);
    return best;
  }
}
'@
[Win]::SetProcessDPIAware() | Out-Null # physical pixels, whatever the display scale

$hwnd = [Win]::Find($ProcessId)
if ($hwnd -eq [IntPtr]::Zero) { throw "no visible window for process $ProcessId" }

# Windows refuses SetForegroundWindow to a background process unless a key was just pressed: a Shift tap first
# (not Alt: VS Code would focus its menu bar, which swallows the next click).
function Set-Front {
  [Win]::keybd_event(0x10, 0, 0, [IntPtr]::Zero)
  [Win]::keybd_event(0x10, 0, 2, [IntPtr]::Zero)
  [Win]::SetForegroundWindow($hwnd) | Out-Null
  Start-Sleep -Milliseconds 150
}

# The visible frame, without the invisible resize borders GetWindowRect includes.
function Get-Frame {
  $r = New-Object Win+RECT
  [Win]::DwmGetWindowAttribute($hwnd, 9, [ref]$r, 16) | Out-Null
  return $r
}

switch ($Action) {
  'resize' {
    [Win]::ShowWindow($hwnd, 9) | Out-Null # restore if maximized
    [Win]::SetWindowPos($hwnd, [IntPtr]::Zero, 40, 40, $Width, $Height, 0x0040) | Out-Null
    Set-Front
  }
  'click' {
    $f = Get-Frame
    $vk = @{ shift = 0x10; ctrl = 0x11 }[$Modifier]
    Set-Front
    if ($vk) { [Win]::keybd_event($vk, 0, 0, [IntPtr]::Zero) }
    [Win]::SetCursorPos($f.Left + $X, $f.Top + $Y) | Out-Null
    [Win]::mouse_event(0x0002, 0, 0, 0, [IntPtr]::Zero) # left down
    [Win]::mouse_event(0x0004, 0, 0, 0, [IntPtr]::Zero) # left up
    if ($vk) { [Win]::keybd_event($vk, 0, 2, [IntPtr]::Zero) } # key up
    [Win]::SetCursorPos($f.Right + 50, $f.Bottom + 50) | Out-Null # no hover effect in the shots
  }
  'drag' {
    $f = Get-Frame
    Set-Front
    [Win]::SetCursorPos($f.Left + $X, $f.Top + $Y) | Out-Null
    [Win]::mouse_event(0x0002, 0, 0, 0, [IntPtr]::Zero)
    # In steps: the page follows mousemove events, a jump would be one move it may miss.
    for ($i = 1; $i -le 10; $i++) {
      [Win]::SetCursorPos($f.Left + $X + ($ToX - $X) * $i / 10, $f.Top + $Y + ($ToY - $Y) * $i / 10) | Out-Null
      Start-Sleep -Milliseconds 30
    }
    [Win]::mouse_event(0x0004, 0, 0, 0, [IntPtr]::Zero)
    [Win]::SetCursorPos($f.Right + 50, $f.Bottom + 50) | Out-Null
  }
  'capture' {
    $w = New-Object Win+RECT
    [Win]::GetWindowRect($hwnd, [ref]$w) | Out-Null
    $f = Get-Frame
    $full = New-Object System.Drawing.Bitmap ($w.Right - $w.Left), ($w.Bottom - $w.Top)
    $g = [System.Drawing.Graphics]::FromImage($full)
    $dc = $g.GetHdc()
    [Win]::PrintWindow($hwnd, $dc, 2) | Out-Null # PW_RENDERFULLCONTENT: Chromium's content, even when covered
    $g.ReleaseHdc($dc)
    $rect = New-Object System.Drawing.Rectangle ($f.Left - $w.Left), ($f.Top - $w.Top), ($f.Right - $f.Left), ($f.Bottom - $f.Top)
    if ($Crop) {
      $c = $Crop.Split(',') | ForEach-Object { [int]$_ }
      # Clamped to the frame: the window's visible size is a few pixels short of the one asked.
      $cw = [Math]::Min($c[2], $rect.Width - $c[0])
      $ch = [Math]::Min($c[3], $rect.Height - $c[1])
      $rect = New-Object System.Drawing.Rectangle ($rect.X + $c[0]), ($rect.Y + $c[1]), $cw, $ch
    }
    $shot = $full.Clone($rect, $full.PixelFormat)
    $shot.Save($Out, [System.Drawing.Imaging.ImageFormat]::Png)
    $shot.Dispose(); $g.Dispose(); $full.Dispose()
    Write-Output "captured $Out ($($rect.Width)x$($rect.Height))"
  }
}

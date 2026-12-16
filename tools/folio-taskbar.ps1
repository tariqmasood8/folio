# Gives Folio's app window its own Windows taskbar identity (name, icon, relaunch command), so that
# Windows shows "Folio" (not "Microsoft Edge") and "Pin to taskbar" pins Folio itself.
# Called by launch.js after the window is opened. It needs no admin rights and does nothing if the window is not found.
param(
  [string]$AppDir = (Split-Path -Parent $MyInvocation.MyCommand.Path),
  [int]$Seconds = 25,
  [switch]$Show
)
$ErrorActionPreference = 'Stop'
$AppId = 'TariqMasood.Folio'

Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
public static class FolioTaskbar {
  [StructLayout(LayoutKind.Sequential, Pack = 4)] public struct PROPERTYKEY { public Guid fmtid; public uint pid; }
  [StructLayout(LayoutKind.Explicit, Size = 24)] public struct PROPVARIANT { [FieldOffset(0)] public ushort vt; [FieldOffset(8)] public IntPtr p; }
  [ComImport, Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IPropertyStore {
    [PreserveSig] int GetCount(out uint c);
    [PreserveSig] int GetAt(uint i, out PROPERTYKEY k);
    [PreserveSig] int GetValue(ref PROPERTYKEY k, out PROPVARIANT v);
    [PreserveSig] int SetValue(ref PROPERTYKEY k, ref PROPVARIANT v);
    [PreserveSig] int Commit();
  }
  delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc cb, IntPtr l);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder sb, int max);
  [DllImport("shell32.dll")] static extern int SHGetPropertyStoreForWindow(IntPtr hwnd, ref Guid riid, out IPropertyStore ps);
  static readonly Guid FMT = new Guid("9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3");   // System.AppUserModel.*
  static readonly Guid IID_PS = new Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99");
  const uint ID = 5, RELAUNCH_CMD = 2, RELAUNCH_ICON = 3, RELAUNCH_NAME = 4;

  public static List<IntPtr> WindowsOf(uint pid) {
    var list = new List<IntPtr>();
    EnumWindows((h, l) => {
      uint p; GetWindowThreadProcessId(h, out p);
      if (p == pid && IsWindowVisible(h)) { var sb = new StringBuilder(64); GetClassName(h, sb, 64); if (sb.ToString() == "Chrome_WidgetWin_1") list.Add(h); }
      return true;
    }, IntPtr.Zero);
    return list;
  }
  static void Put(IPropertyStore ps, uint pid, string s) {
    var k = new PROPERTYKEY { fmtid = FMT, pid = pid };
    var v = new PROPVARIANT { vt = 31, p = Marshal.StringToCoTaskMemUni(s) };   // VT_LPWSTR
    int hr = ps.SetValue(ref k, ref v);
    Marshal.FreeCoTaskMem(v.p);
    if (hr != 0) throw new COMException("SetValue " + pid, hr);
  }
  public static string Apply(IntPtr hwnd, string id, string cmd, string icon, string name) {
    Guid iid = IID_PS; IPropertyStore ps;
    int hr = SHGetPropertyStoreForWindow(hwnd, ref iid, out ps);
    if (hr != 0) throw new COMException("SHGetPropertyStoreForWindow", hr);
    try {
      Put(ps, RELAUNCH_CMD, cmd); Put(ps, RELAUNCH_ICON, icon); Put(ps, RELAUNCH_NAME, name); Put(ps, ID, id);
      ps.Commit();
      return GetId(ps);
    } finally { Marshal.ReleaseComObject(ps); }
  }
  static string GetId(IPropertyStore ps) {
    var k = new PROPERTYKEY { fmtid = FMT, pid = ID }; PROPVARIANT v;
    if (ps.GetValue(ref k, out v) != 0 || v.vt != 31) return null;
    return Marshal.PtrToStringUni(v.p);
  }
  public static string ReadId(IntPtr hwnd) {
    Guid iid = IID_PS; IPropertyStore ps;
    if (SHGetPropertyStoreForWindow(hwnd, ref iid, out ps) != 0) return null;
    try { return GetId(ps); } finally { Marshal.ReleaseComObject(ps); }
  }
}
'@

# find Folio's browser process (the one that owns the --app window of the Folio profile)
$deadline = (Get-Date).AddSeconds($Seconds)
$done = @{}
$wscript = Join-Path $env:SystemRoot 'System32\wscript.exe'
$cmd  = '"' + $wscript + '" "' + (Join-Path $AppDir 'Folio.vbs') + '"'
$icon = (Join-Path $AppDir 'public\icon.ico') + ',0'
while ((Get-Date) -lt $deadline) {
  $procs = Get-CimInstance Win32_Process -Filter "Name='msedge.exe' OR Name='chrome.exe'" |
    Where-Object { $_.CommandLine -match '--app=http://127\.0\.0\.1' -and $_.CommandLine -match 'LatexClaudeStudio' -and $_.CommandLine -notmatch '--type=' }
  foreach ($p in $procs) {
    foreach ($h in [FolioTaskbar]::WindowsOf([uint32]$p.ProcessId)) {
      if ($done.ContainsKey([string]$h)) { continue }
      $before = [FolioTaskbar]::ReadId($h)
      $after = [FolioTaskbar]::Apply($h, $AppId, $cmd, $icon, 'Folio')
      $done[[string]$h] = $true
      if ($Show) { "window $h : '$before' -> '$after'" }
    }
  }
  if ($done.Count -gt 0) { Start-Sleep -Seconds 2; if ($Seconds -le 25) { break } }   # also catch a second window opened right after
  Start-Sleep -Milliseconds 400
}

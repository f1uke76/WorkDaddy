Option Explicit
' WorkBuddy launch proxy (ASCII only - WSH parses these files as ANSI)
' 1) adapt WorkBuddy target path for the current version
' 2) start WorkDaddy, which relaunches WorkBuddy with the CDP port
Dim fso, sh, base, nodeExe, fixScript, launcherExe, logFile, cmdFix, cmdLaunch, rc

Set fso = CreateObject("Scripting.FileSystemObject")
Set sh = CreateObject("WScript.Shell")

base = "D:\Program Files\WorkDaddy"
nodeExe = base & "\scripts\runtime\node\node.exe"
fixScript = base & "\fix-target.js"
launcherExe = base & "\WorkDaddyLauncher.exe"
logFile = base & "\proxy-launch.log"

Sub Log(msg)
  On Error Resume Next
  Dim f
  Set f = fso.OpenTextFile(logFile, 8, True)
  f.WriteLine Now & "  " & msg
  f.Close
End Sub

Log "=== proxy launch start ==="

If Not fso.FileExists(nodeExe) Then
  Log "missing node runtime: " & nodeExe
  WScript.Quit 1
End If

cmdFix = """" & nodeExe & """ """ & fixScript & """"
On Error Resume Next
rc = sh.Run(cmdFix, 0, True)
If Err.Number <> 0 Then
  Log "fix-target failed: " & Err.Description
  Err.Clear
Else
  Log "fix-target done rc=" & rc
End If

If fso.FileExists(launcherExe) Then
  cmdLaunch = """" & launcherExe & """"
  rc = sh.Run(cmdLaunch, 0, False)
  If Err.Number <> 0 Then
    Log "launch WorkDaddy failed: " & Err.Description
    Err.Clear
  Else
    Log "WorkDaddy launched"
  End If
Else
  Log "missing launcher: " & launcherExe
End If

' Web console side services: one supervisor keeps them alive.
' It only observes ports/processes and (re)starts the missing piece; it never
' modifies daemon.js, never rebinds its listener, never proxies /api traffic.
Dim stackStart, wscriptExe
wscriptExe = WScript.FullName
stackStart = base & "\stack-start.vbs"
If fso.FileExists(stackStart) Then
  rc = sh.Run("""" & wscriptExe & """ """ & stackStart & """", 0, False)
  Log "web service stack start requested rc=" & rc
End If

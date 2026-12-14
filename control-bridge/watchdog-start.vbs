' WorkDaddy watchdog - silent detached start (ASCII only)
' watchdog pulls up daemon and auto-restarts it if it dies.
Option Explicit
Dim fso, sh, base, nodeExe, wdJs, cmd
Set fso = CreateObject("Scripting.FileSystemObject")
Set sh = CreateObject("WScript.Shell")
base = fso.GetParentFolderName(WScript.ScriptFullName)
nodeExe = base & "\scripts\runtime\node\node.exe"
wdJs = base & "\scripts\watchdog.js"
If Not fso.FileExists(nodeExe) Then WScript.Quit 0
If Not fso.FileExists(wdJs) Then WScript.Quit 0
cmd = """" & nodeExe & """ """ & wdJs & """"
sh.Run cmd, 0, False

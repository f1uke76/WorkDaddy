' WorkDaddy service stack - silent detached start (ASCII only)
' Starts stack-supervisor.js, which keeps daemon/watchdog/bridge/relay alive.
' Safe to run repeatedly: supervisor itself holds a loopback lock port 47936.
Option Explicit
Dim fso, sh, base, nodeExe, supJs, cmd
Set fso = CreateObject("Scripting.FileSystemObject")
Set sh = CreateObject("WScript.Shell")
base = fso.GetParentFolderName(WScript.ScriptFullName)
nodeExe = base & "\scripts\runtime\node\node.exe"
supJs = base & "\stack-supervisor.js"
If Not fso.FileExists(nodeExe) Then WScript.Quit 0
If Not fso.FileExists(supJs) Then WScript.Quit 0
cmd = """" & nodeExe & """ """ & supJs & """"
sh.Run cmd, 0, False

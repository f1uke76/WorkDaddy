' WorkDaddy control-bridge - silent detached start (ASCII only)
Option Explicit
Dim fso, sh, base, nodeExe, bridgeJs, cmd
Set fso = CreateObject("Scripting.FileSystemObject")
Set sh = CreateObject("WScript.Shell")
base = fso.GetParentFolderName(WScript.ScriptFullName)
nodeExe = base & "\scripts\runtime\node\node.exe"
bridgeJs = base & "\control-bridge\control-bridge.js"
If Not fso.FileExists(nodeExe) Then WScript.Quit 0
If Not fso.FileExists(bridgeJs) Then WScript.Quit 0
cmd = """" & nodeExe & """ """ & bridgeJs & """"
sh.Run cmd, 0, False

' WorkDaddy web console - relay agent silent start (ASCII only)
' Single-instance guard: skip if a wbs-relay-agent process is already running,
' to avoid two agents both consuming switch commands.
Option Explicit
Dim fso, sh, base, nodeExe, agentJs, cmd
Dim wmi, procs, p
Set fso = CreateObject("Scripting.FileSystemObject")
Set sh = CreateObject("WScript.Shell")
base = fso.GetParentFolderName(WScript.ScriptFullName)
nodeExe = base & "\scripts\runtime\node\node.exe"
agentJs = base & "\web-relay\wbs-relay-agent.js"
If Not fso.FileExists(nodeExe) Then WScript.Quit 0
If Not fso.FileExists(agentJs) Then WScript.Quit 0

On Error Resume Next
Set wmi = GetObject("winmgmts:\\.\root\cimv2")
If Err.Number = 0 Then
  Set procs = wmi.ExecQuery("Select CommandLine from Win32_Process Where Name = 'node.exe'")
  For Each p In procs
    If InStr(1, p.CommandLine, "wbs-relay-agent.js", 1) > 0 Then
      WScript.Quit 0
    End If
  Next
End If
Err.Clear
On Error GoTo 0

cmd = """" & nodeExe & """ """ & agentJs & """"
sh.Run cmd, 0, False

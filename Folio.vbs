' Starts Folio without a console window.
' Optional argument: a .tex/.qmd/.Rmd/.md file or folder to open.
Set sh = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
dir = fso.GetParentFolderName(WScript.ScriptFullName)
nodeExe = dir & "\node.exe"
If Not fso.FileExists(nodeExe) Then nodeExe = "node"
cmd = """" & nodeExe & """ """ & dir & "\launch.js"""
If WScript.Arguments.Count > 0 Then cmd = cmd & " """ & WScript.Arguments(0) & """"
sh.Run cmd, 0, False

Set WshShell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
repoDir = fso.GetParentFolderName(WScript.ScriptFullName)
WshShell.CurrentDirectory = repoDir
pyw = repoDir & "\.venv\Scripts\pythonw.exe"
If fso.FileExists(pyw) Then
    WshShell.Run """" & pyw & """ -m server.main --qr", 0, False
Else
    WshShell.Run "pythonw -m server.main --qr", 0, False
End If

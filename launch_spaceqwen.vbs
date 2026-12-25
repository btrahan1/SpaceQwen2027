' Space Qwen 2027 Launcher - starts the game server if needed, then opens the
' game in its own dedicated Chrome app window. Click again to bring it to front.
Option Explicit

Dim sh, fso, baseDir, portcheck, resultFile, url, chromeExe, profileDir
Set sh = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")

baseDir = "C:\Projects\SpaceQwen2027"
portcheck = baseDir & "\tools\portcheck.ps1"
resultFile = baseDir & "\_portcheck.txt"
url = "http://127.0.0.1:5500/"
chromeExe = "C:\Program Files\Google\Chrome\Application\chrome.exe"
profileDir = baseDir & "\chrome-profile"

' 1) probe the port (writes UP/DOWN to resultFile)
If fso.FileExists(resultFile) Then fso.DeleteFile(resultFile)
sh.Run "powershell.exe -ExecutionPolicy Bypass -NoProfile -File """ & portcheck & """ 5500 """ & resultFile & """", 0, False
WScript.Sleep 1200

Dim up
up = "DOWN"
If fso.FileExists(resultFile) Then
  up = Trim(fso.OpenTextFile(resultFile).ReadAll)
End If

' 2) if server is down, start it hidden
If UCase(up) <> "UP" Then
  sh.CurrentDirectory = baseDir
  sh.Run "pythonw.exe server.py", 0, False
  WScript.Sleep 2500
End If

' 3) open the game in a dedicated Chrome app window (or default browser fallback)
If fso.FileExists(chromeExe) Then
  sh.Run """" & chromeExe & """ --user-data-dir=""" & profileDir & """ --app=" & url & " --window-size=1440,900 --window-position=100,60", 1, False
Else
  sh.Run url, 1, False
End If
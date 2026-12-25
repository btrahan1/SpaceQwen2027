# Port check helper: writes "UP" or "DOWN" to a result file.
# Called hidden by launch_raidbot.vbs. Pure ASCII.
param([int]$Port = 4900, [string]$ResultFile = "C:\Projects\HeroWarsBot\_portcheck.txt")
$result = "DOWN"
try {
    $client = New-Object System.Net.Sockets.TcpClient
    $async = $client.BeginConnect("127.0.0.1", $Port, $null, $null)
    $wait = $async.AsyncWaitHandle.WaitOne(1000, $false)
    if ($wait -and $client.Connected) { $result = "UP" }
    $client.Close()
} catch {
    $result = "DOWN"
}
[System.IO.File]::WriteAllText($ResultFile, $result)
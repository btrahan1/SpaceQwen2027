# Space Qwen 2027 - intro cutscene: Kokoro narration + ffmpeg Ken Burns stitch
# NOTE: ErrorActionPreference must stay 'Continue' — ffmpeg writes stats to stderr,
# and with 'Stop' + 2>&1 PowerShell turns the first stderr line into a terminating error.
$ErrorActionPreference = 'Continue'
$base = 'http://127.0.0.1:4000'
$texDir = 'C:\Projects\SpaceQwen2027\static\textures'
$work = 'C:\Projects\SpaceQwen2027\static\cutscene'
$null = New-Item -ItemType Directory -Force -Path $work
$bodyFile = Join-Path $env:TEMP 'sq_tts_body.json'

# narration lines matched to keyframes (cs1..cs5)
$lines = @(
  'In the year twenty twenty-seven, the space between the stars became home to those brave enough to chase their fortune.'
  'Every empire begins with a single departure.'
  'Sixteen systems. Three factions. Infinite horizons.'
  'Buy low. Sell high. Forge your legend among the stars.'
  'This is your galaxy, Captain. This is Space Qwen Twenty Twenty-Seven.'
)
$frames = @('cs1_nebula.jpg','cs2_launch.jpg','cs3_gasgiant.jpg','cs4_bazaar.jpg','cs5_warp.jpg')

# 1) synthesize + download each narration line
$durs = @()
for ($i = 0; $i -lt $lines.Count; $i++) {
  $body = '{"text":"' + $lines[$i] + '","voice":"bm_george","speed":0.95}'
  [System.IO.File]::WriteAllText($bodyFile, $body, (New-Object System.Text.UTF8Encoding($false)))
  Write-Host ("tts line {0} ..." -f ($i + 1))
  $r = Invoke-RestMethod -Uri ($base + '/api/tts') -Method Post -ContentType 'application/json' -InFile $bodyFile -TimeoutSec 120
  $wav = Join-Path $work ('line' + ($i + 1) + '.wav')
  Invoke-WebRequest -Uri ($base + $r.wavUrl) -OutFile $wav -TimeoutSec 60
  $durs += [double]$r.durationSec
  Write-Host ("  line {0}: {1:N1}s -> {2}" -f ($i + 1), $r.durationSec, $wav)
}

# 2) locate ffmpeg (QwenMovieStudio's bundled ffmpeg-static, else staged copy, else PATH)
$ffmpeg = 'C:\Projects\QwenMovieStudio\node_modules\ffmpeg-static\ffmpeg.exe'
if (-not (Test-Path $ffmpeg)) { $ffmpeg = 'C:\Projects\5090Laptop\bin\ffmpeg.exe' }
if (-not (Test-Path $ffmpeg)) { $ffmpeg = 'ffmpeg' }
Write-Host ("using ffmpeg: {0}" -f $ffmpeg)

# 3) build Ken Burns segments (7s each, 25fps, 1280x720) with fade in/out
$segFiles = @()
for ($i = 0; $i -lt $frames.Count; $i++) {
  $img = Join-Path $texDir $frames[$i]
  $seg = Join-Path $work ('seg' + ($i + 1) + '.mp4')
  $segFiles += $seg
  $vf = "scale=1280:720:force_original_aspect_ratio=increase,crop=1280:720,zoompan=z='min(zoom+0.0009,1.18)':d=175:s=1280x720:fps=25,fade=t=in:st=0:d=0.6,fade=t=out:st=6.4:d=0.6,format=yuv420p"
  & $ffmpeg -y -loop 1 -i $img -vf $vf -t 7 -c:v libx264 -preset fast -crf 20 $seg 2>&1 | Out-Null
  Write-Host ("  segment {0} done" -f ($i + 1))
}

# 4) crossfade segments (0.8s) into one video track
$inputs = @()
foreach ($s in $segFiles) { $inputs += '-i'; $inputs += $s }
$fc = ''
$prev = '[0:v]'
for ($i = 1; $i -lt $segFiles.Count; $i++) {
  $offset = ($i * 7) - ($i * 0.8)   # each xfade overlaps 0.8s
  $out = if ($i -eq $segFiles.Count - 1) { '[vout]' } else { ('[x' + $i + ']') }
  $fc += $prev + '[' + $i + ':v]xfade=transition=fade:duration=0.8:offset=' + $offset + $out + ';'
  $prev = $out
}
$fc = $fc.TrimEnd(';')
$vidOnly = Join-Path $work 'video_only.mp4'
& $ffmpeg -y @inputs -filter_complex $fc -map '[vout]' -c:v libx264 -preset fast -crf 20 $vidOnly 2>&1 | Out-Null
Write-Host 'video crossfade done'

# 5) build audio track: each line delayed to its segment start (segment i starts at i*6.2s)
$ai = @()
for ($i = 1; $i -le $durs.Count; $i++) { $ai += '-i'; $ai += (Join-Path $work ('line' + $i + '.wav')) }
$afc = ''
for ($i = 0; $i -lt $durs.Count; $i++) {
  $startMs = [int](($i * 6.2) * 1000)
  $afc += '[' + $i + ':a]adelay=' + $startMs + '|' + $startMs + '[a' + $i + '];'
}
$mix = ''
for ($i = 0; $i -lt $durs.Count; $i++) { $mix += '[a' + $i + ']' }
$afc += $mix + 'amix=inputs=' + $durs.Count + ':duration=longest:normalize=0[aout]'
$audioOnly = Join-Path $work 'audio_only.m4a'
& $ffmpeg -y @ai -filter_complex $afc -map '[aout]' -c:a aac -b:a 192k $audioOnly 2>&1 | Out-Null
Write-Host 'audio track done'

# 6) mux video + audio -> intro.mp4
$final = Join-Path $texDir 'intro.mp4'
& $ffmpeg -y -i $vidOnly -i $audioOnly -c:v copy -c:a copy -shortest $final 2>&1 | Out-Null
Write-Host ("FINAL: {0} ({1:N0} bytes)" -f $final, (Get-Item $final).Length)
Write-Host 'INTRO CUTSCENE DONE'
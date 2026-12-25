# Space Qwen 2027 - art pass 2: station backdrops (3 factions) + cutscene keyframes (5)
$ErrorActionPreference = 'Stop'
$base = 'http://127.0.0.1:4000'
$outDir = 'C:\Projects\SpaceQwen2027\static\textures'
$bodyFile = Join-Path $env:TEMP 'sq_art2_body.json'

$defs = @(
  @{ f='station_us.jpg'; w=1344; h=768; s=111; p='cinematic exterior of a pristine military-style orbital space station, clean white and blue hull panels, glowing hangar bays, patrol frigates docked, authoritative high-tech architecture, dark starfield background, cinematic lighting, no text, no watermark, no logos' },
  @{ f='station_kg.jpg'; w=1344; h=768; s=222; p='cinematic exterior of an elegant golden trading hub space station, curved amber-lit hull, bustling docking rings, cargo freighters arriving, luxurious commercial architecture, warm lighting, dark starfield background, cinematic, no text, no watermark, no logos' },
  @{ f='station_ft.jpg'; w=1344; h=768; s=333; p='cinematic exterior of a lawless frontier space outpost station, scavenged welded hull plates, jury-rigged docking clamps, flickering neon signs, gritty rundown architecture, dim red and orange lights, dark starfield background, cinematic, no text, no watermark, no logos' },
  @{ f='cs1_nebula.jpg'; w=1344; h=768; s=444; p='vast purple and teal nebula filling the frame, thousands of stars, a distant ringed planet silhouetted against the gas, epic space opera establishing shot, cinematic, dark, no text, no watermark' },
  @{ f='cs2_launch.jpg'; w=1344; h=768; s=555; p='small sleek freighter spaceship launching from a huge illuminated orbital spaceport dock, night launch, bright engine glow, station city lights below, cinematic wide shot, no text, no watermark' },
  @{ f='cs3_gasgiant.jpg'; w=1344; h=768; s=666; p='freighter spaceship flying close past a massive gas giant planet with swirling purple and violet cloud bands, dramatic low perspective, cinematic, no text, no watermark' },
  @{ f='cs4_bazaar.jpg'; w=1344; h=768; s=777; p='bustling spaceport bazaar with colorful neon signs, docked cargo freighters, alien traders and ships, busy market lights, cinematic wide shot, no text, no watermark' },
  @{ f='cs5_warp.jpg'; w=1344; h=768; s=888; p='freighter spaceship jumping to lightspeed, brilliant warp streaks of light stretching into a tunnel of stars, intense motion blur, cinematic, no text, no watermark' }
)

foreach ($d in $defs) {
  $body = '{"prompt":"' + $d.p + '","width":' + $d.w + ',"height":' + $d.h + ',"seed":' + $d.s + '}'
  [System.IO.File]::WriteAllText($bodyFile, $body, (New-Object System.Text.UTF8Encoding($false)))
  Write-Host ("generating {0} ..." -f $d.f)
  $r = Invoke-RestMethod -Uri ($base + '/api/comfy/frame') -Method Post -ContentType 'application/json' -InFile $bodyFile -TimeoutSec 240
  Write-Host ("  -> {0} (cached={1})" -f $r.imageUrl, $r.cached)
  $dest = Join-Path $outDir $d.f
  Invoke-WebRequest -Uri ($base + $r.imageUrl) -OutFile $dest -TimeoutSec 120
  Write-Host ("  saved {0} ({1:N0} bytes)" -f $dest, (Get-Item $dest).Length)
}
Write-Host 'ART PASS 2 GENERATION DONE'
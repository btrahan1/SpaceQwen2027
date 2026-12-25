# Space Qwen 2027 - art pass: generate planet textures + title art via QwenMovieStudio /api/comfy/frame (Flux schnell on RTX 5090)
$ErrorActionPreference = 'Stop'
$base = 'http://127.0.0.1:4000'
$outDir = 'C:\Projects\SpaceQwen2027\static\textures'
$bodyFile = Join-Path $env:TEMP 'sq_art_body.json'

$defs = @(
  @{ f='planet_rocky.jpg';  w=1024; h=512; s=101; p='equirectangular planet surface texture map, arid rocky desert world, cracked orange and tan canyonlands, impact craters, sand dunes, aerial satellite view, seamless, no clouds, no text, no watermark' },
  @{ f='planet_ice.jpg';    w=1024; h=512; s=202; p='equirectangular planet surface texture map, frozen ice world, pale blue glaciers, white snowfields, cracked sea ice, cyan crevasses, aerial satellite view, seamless, no clouds, no text, no watermark' },
  @{ f='planet_gas.jpg';    w=1024; h=512; s=303; p='equirectangular gas giant planet texture, swirling horizontal cloud bands, purple violet and lavender storm bands, great oval storm, seamless, no text, no watermark' },
  @{ f='planet_ocean.jpg';  w=1024; h=512; s=404; p='equirectangular planet surface texture map, living ocean world, deep blue seas, green archipelago continents, white spiral cloud swirls, aerial satellite view, seamless, no text, no watermark' },
  @{ f='planet_lava.jpg';   w=1024; h=512; s=505; p='equirectangular planet surface texture map, volcanic lava world, black basalt rock, glowing orange lava rivers, ember cracks, ash fields, aerial satellite view, seamless, no text, no watermark' },
  @{ f='planet_jungle.jpg'; w=1024; h=512; s=606; p='equirectangular planet surface texture map, toxic jungle world, dense emerald and teal rainforest canopy, violet river deltas, misty valleys, aerial satellite view, seamless, no text, no watermark' },
  @{ f='title_bg.jpg';      w=1344; h=768; s=707; p='epic space opera key art, sleek lone freighter spaceship flying toward a massive ringed planet, purple and teal nebula, starfield, cinematic lighting, dramatic composition, dark corners for title text, no text, no watermark, no logos' }
)

foreach ($d in $defs) {
  $body = '{"prompt":"' + $d.p + '","width":' + $d.w + ',"height":' + $d.h + ',"seed":' + $d.s + '}'
  [System.IO.File]::WriteAllText($bodyFile, $body, (New-Object System.Text.UTF8Encoding($false)))
  Write-Host ("generating {0} ..." -f $d.f)
  $r = Invoke-RestMethod -Uri ($base + '/api/comfy/frame') -Method Post -ContentType 'application/json' -InFile $bodyFile -TimeoutSec 240
  Write-Host ("  -> {0} (cached={1}, ckpt={2})" -f $r.imageUrl, $r.cached, $r.checkpoint)
  $dest = Join-Path $outDir $d.f
  Invoke-WebRequest -Uri ($base + $r.imageUrl) -OutFile $dest -TimeoutSec 120
  $len = (Get-Item $dest).Length
  Write-Host ("  saved {0} ({1:N0} bytes)" -f $dest, $len)
}
Write-Host 'ART PASS GENERATION DONE'
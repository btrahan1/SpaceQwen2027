# Generate spaceqwen.ico (64x64 PNG wrapped in an ICO container) using System.Drawing
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

$size = 64
$bmp = New-Object System.Drawing.Bitmap($size, $size)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias

# dark space background with subtle vertical gradient
$bg = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
  (New-Object System.Drawing.Rectangle(0, 0, $size, $size)),
  [System.Drawing.Color]::FromArgb(255, 8, 12, 24),
  [System.Drawing.Color]::FromArgb(255, 16, 24, 48),
  [System.Drawing.Drawing2D.LinearGradientMode]::Vertical)
$g.FillRectangle($bg, 0, 0, $size, $size)

# a few stars
$star = [System.Drawing.Brushes]::White
foreach ($p in @( @(10,12,1.4), @(50,8,1.1), @(20,44,1.0), @(54,40,1.5), @(38,20,0.9), @(12,30,0.8) )) {
  $g.FillEllipse($star, [single]($p[0]), [single]($p[1]), [single]($p[2]*2), [single]($p[2]*2))
}

# cyan nebula glow (soft ellipse)
$glow = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(60, 53, 224, 255))
$g.FillEllipse($glow, 6, 30, 40, 26)

# amber freighter: triangle pointing up-right
$ship = @(
  (New-Object System.Drawing.PointF(44, 16)),
  (New-Object System.Drawing.PointF(52, 44)),
  (New-Object System.Drawing.PointF(36, 34))
)
$shipBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 255, 179, 71))
$g.FillPolygon($shipBrush, $ship)
# engine glow
$eng = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(200, 255, 120, 40))
$g.FillEllipse($eng, 33, 36, 7, 7)

$g.Dispose()

# save PNG to memory, wrap in ICO container
$ms = New-Object System.IO.MemoryStream
$bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
$png = $ms.ToArray()
$bmp.Dispose()

$icoPath = 'C:\Projects\SpaceQwen2027\spaceqwen.ico'
$fs = [System.IO.File]::Create($icoPath)
$bw = New-Object System.IO.BinaryWriter($fs)
$bw.Write([UInt16]0)          # reserved
$bw.Write([UInt16]1)          # type: icon
$bw.Write([UInt16]1)          # count
$bw.Write([Byte]($size -band 0xFF))   # width (64)
$bw.Write([Byte]($size -band 0xFF))   # height (64)
$bw.Write([Byte]0)            # colors
$bw.Write([Byte]0)            # reserved
$bw.Write([UInt16]1)          # planes
$bw.Write([UInt16]32)         # bit count
$bw.Write([UInt32]$png.Length) # bytes in resource
$bw.Write([UInt32]6)          # offset
$bw.Write($png)
$bw.Close()
Write-Host ("ICO written: {0} ({1:N0} bytes)" -f $icoPath, (Get-Item $icoPath).Length)
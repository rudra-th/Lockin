# Lockin, desktop icon set.
# Draws the ring mark (lime gradient ring, top bead, center lock dot) and
# writes every PNG size plus a multi-size PNG-compressed icon.ico into
# desktop/src-tauri/icons. Run from the repo root:
#   powershell -NoProfile -ExecutionPolicy Bypass -File tools/gen-desktop-icons.ps1

Add-Type -AssemblyName System.Drawing

$root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$out = Join-Path $root 'desktop\src-tauri\icons'
New-Item -ItemType Directory -Force -Path $out | Out-Null

function New-RoundRectPath([single]$x, [single]$y, [single]$w, [single]$h, [single]$r) {
  $path = New-Object System.Drawing.Drawing2D.GraphicsPath
  $d = $r * 2
  $path.AddArc($x, $y, $d, $d, 180, 90)
  $path.AddArc($x + $w - $d, $y, $d, $d, 270, 90)
  $path.AddArc($x + $w - $d, $y + $h - $d, $d, $d, 0, 90)
  $path.AddArc($x, $y + $h - $d, $d, $d, 90, 90)
  $path.CloseFigure()
  return $path
}

function New-MarkBitmap([int]$size) {
  $bmp = New-Object System.Drawing.Bitmap($size, $size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
  $g.Clear([System.Drawing.Color]::Transparent)

  $s = [single]$size / 40.0
  # tile
  $tile = New-RoundRectPath (0.6 * $s) (0.6 * $s) (38.8 * $s) (38.8 * $s) (10.4 * $s)
  $rect = New-Object System.Drawing.RectangleF(0, 0, $size, $size)
  $tileBrush = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
    $rect,
    [System.Drawing.Color]::FromArgb(255, 23, 28, 37),
    [System.Drawing.Color]::FromArgb(255, 8, 9, 12),
    55.0)
  $g.FillPath($tileBrush, $tile)
  $edge = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(34, 255, 255, 255), [single](1.4 * $s))
  $g.DrawPath($edge, $tile)

  $cx = 20.0 * $s; $cy = 20.0 * $s; $r = 10.6 * $s
  $stroke = 4.4 * $s
  $rectRing = New-Object System.Drawing.RectangleF(([single]($cx - $r)), ([single]($cy - $r)), ([single](2 * $r)), ([single](2 * $r)))

  # track ring
  $track = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(40, 198, 242, 78), [single](4.2 * $s))
  $g.DrawEllipse($track, $rectRing)

  # bright 270 degree arc, round caps, gap at the top
  $arcBrush = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
    $rectRing,
    [System.Drawing.Color]::FromArgb(255, 230, 255, 133),
    [System.Drawing.Color]::FromArgb(255, 155, 212, 42),
    45.0)
  $arc = New-Object System.Drawing.Pen($arcBrush, [single]$stroke)
  $arc.StartCap = [System.Drawing.Drawing2D.LineCap]::Round
  $arc.EndCap = [System.Drawing.Drawing2D.LineCap]::Round
  $g.DrawArc($arc, $rectRing, -45, 270)

  # top bead
  $beadBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 217, 255, 110))
  $br = 2.15 * $s
  $g.FillEllipse($beadBrush, [single]($cx - $br), [single]($cy - $r - $br), [single](2 * $br), [single](2 * $br))

  # center lock dot
  $dotBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 198, 242, 78))
  $cr = 3.7 * $s
  $g.FillEllipse($dotBrush, [single]($cx - $cr), [single]($cy - $cr), [single](2 * $cr), [single](2 * $cr))
  $holeBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 11, 13, 17))
  $hr = 1.45 * $s
  $g.FillEllipse($holeBrush, [single]($cx - $hr), [single]($cy - $hr), [single](2 * $hr), [single](2 * $hr))

  $g.Dispose(); $tileBrush.Dispose(); $arcBrush.Dispose(); $arc.Dispose(); $track.Dispose(); $beadBrush.Dispose(); $dotBrush.Dispose(); $holeBrush.Dispose(); $edge.Dispose(); $tile.Dispose()
  return $bmp
}

function Save-Png([int]$size, [string]$name) {
  $bmp = New-MarkBitmap $size
  $path = Join-Path $out $name
  $bmp.Save($path, [System.Drawing.Imaging.ImageFormat]::Png)
  $bmp.Dispose()
}

$master = New-MarkBitmap 1024
function Save-Scaled([int]$size, [string]$name) {
  $bmp = New-Object System.Drawing.Bitmap($size, $size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
  $g.Clear([System.Drawing.Color]::Transparent)
  $g.DrawImage($master, 0, 0, $size, $size)
  $g.Dispose()
  $bmp.Save((Join-Path $out $name), [System.Drawing.Imaging.ImageFormat]::Png)
  $bmp.Dispose()
}

Save-Png 32 '32x32.png'
Save-Png 64 '64x64.png'
Save-Png 128 '128x128.png'
Save-Png 256 '128x128@2x.png'
Save-Png 512 'icon.png'
Save-Png 30 'Square30x30Logo.png'
Save-Png 44 'Square44x44Logo.png'
Save-Png 71 'Square71x71Logo.png'
Save-Png 89 'Square89x89Logo.png'
Save-Png 107 'Square107x107Logo.png'
Save-Png 142 'Square142x142Logo.png'
Save-Png 150 'Square150x150Logo.png'
Save-Png 284 'Square284x284Logo.png'
Save-Png 310 'Square310x310Logo.png'
Save-Png 50 'StoreLogo.png'
$master.Dispose()

# Multi-size .ico with PNG-compressed entries (Vista+).
$sizes = 16, 20, 24, 32, 40, 48, 64, 128, 256
$pngs = @()
foreach ($sz in $sizes) {
  $bmp = New-MarkBitmap $sz
  $ms = New-Object System.IO.MemoryStream
  $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
  $pngs += ,($ms.ToArray())
  $ms.Dispose(); $bmp.Dispose()
}
$fs = [System.IO.File]::Create((Join-Path $out 'icon.ico'))
$bw = New-Object System.IO.BinaryWriter($fs)
$bw.Write([UInt16]0); $bw.Write([UInt16]1); $bw.Write([UInt16]$sizes.Count)
$offset = 6 + 16 * $sizes.Count
for ($i = 0; $i -lt $sizes.Count; $i++) {
  $sz = $sizes[$i]
  $b = if ($sz -ge 256) { 0 } else { $sz }
  $bw.Write([byte]$b); $bw.Write([byte]$b); $bw.Write([byte]0); $bw.Write([byte]0)
  $bw.Write([UInt16]1); $bw.Write([UInt16]32)
  $bw.Write([UInt32]$pngs[$i].Length); $bw.Write([UInt32]$offset)
  $offset += $pngs[$i].Length
}
foreach ($png in $pngs) { $bw.Write($png) }
$bw.Flush(); $bw.Dispose(); $fs.Dispose()

Write-Output ("desktop icons written to " + $out)

# Gera build/icon.png (512) e build/icon.ico (16..256) no estilo do Merlin Driver.
Add-Type -AssemblyName System.Drawing

$repo = Split-Path -Parent $PSScriptRoot
$build = Join-Path $repo 'build'
New-Item -ItemType Directory -Force -Path $build | Out-Null

function New-MerlinBitmap([int]$size) {
  $bmp = New-Object System.Drawing.Bitmap $size, $size, ([System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
  $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
  $g.Clear([System.Drawing.Color]::Transparent)
  $g.ScaleTransform([single]($size / 256.0), [single]($size / 256.0))

  # squircle de fundo
  $m = 14.0
  $r = 58.0
  $d = $r * 2.0
  $path = New-Object System.Drawing.Drawing2D.GraphicsPath
  $path.AddArc($m, $m, $d, $d, 180, 90)
  $path.AddArc(256 - $m - $d, $m, $d, $d, 270, 90)
  $path.AddArc(256 - $m - $d, 256 - $m - $d, $d, $d, 0, 90)
  $path.AddArc($m, 256 - $m - $d, $d, $d, 90, 90)
  $path.CloseFigure()

  $gradRect = New-Object System.Drawing.RectangleF 0, 0, 256, 256
  $c1 = [System.Drawing.Color]::FromArgb(255, 111, 240, 214)
  $c2 = [System.Drawing.Color]::FromArgb(255, 82, 190, 255)
  $c3 = [System.Drawing.Color]::FromArgb(255, 159, 169, 255)
  $angle = [single]45
  $brush = [System.Drawing.Drawing2D.LinearGradientBrush]::new($gradRect, $c1, $c3, $angle)
  $blend = New-Object System.Drawing.Drawing2D.ColorBlend
  $blend.Colors = @($c1, $c2, $c3)
  $blend.Positions = @([single]0.0, [single]0.52, [single]1.0)
  $brush.InterpolationColors = $blend
  $g.FillPath($brush, $path)
  $brush.Dispose()

  # brilho superior
  $hlPath = New-Object System.Drawing.Drawing2D.GraphicsPath
  $hlPath.AddEllipse(-50, -120, 356, 240)
  $hlRect = [System.Drawing.RectangleF]::new([single]0, [single]0, [single]256, [single]140)
  $hlA = [System.Drawing.Color]::FromArgb(70, 255, 255, 255)
  $hlB = [System.Drawing.Color]::FromArgb(0, 255, 255, 255)
  $hlAngle = [single]90
  $hlBrush = [System.Drawing.Drawing2D.LinearGradientBrush]::new($hlRect, $hlA, $hlB, $hlAngle)
  $g.SetClip($path)
  $g.FillPath($hlBrush, $hlPath)
  $g.ResetClip()
  $hlBrush.Dispose(); $hlPath.Dispose()

  # estrela de quatro pontas (marca)
  function Add-Star([System.Drawing.Drawing2D.GraphicsPath]$p, [single]$cx, [single]$cy, [single]$R, [single]$k) {
    $t = $cx; $b = $cy + $R; $l = $cx - $R; $rr = $cx + $R
    $top = $cy - $R
    $p.StartFigure()
    $p.AddBezier($cx, $top, ($cx + $R * $k), ($cy - $R * $k), ($cx + $R * $k), ($cy - $R * $k), $rr, $cy)
    $p.AddBezier($rr, $cy, ($cx + $R * $k), ($cy + $R * $k), ($cx + $R * $k), ($cy + $R * $k), $cx, $b)
    $p.AddBezier($cx, $b, ($cx - $R * $k), ($cy + $R * $k), ($cx - $R * $k), ($cy + $R * $k), $l, $cy)
    $p.AddBezier($l, $cy, ($cx - $R * $k), ($cy - $R * $k), ($cx - $R * $k), ($cy - $R * $k), $cx, $top)
    $p.CloseFigure()
  }
  $star = New-Object System.Drawing.Drawing2D.GraphicsPath
  Add-Star $star 124 118 80 0.12
  Add-Star $star 201 190 30 0.12

  # sombra suave
  $shadow = New-Object System.Drawing.Drawing2D.GraphicsPath
  $shadow.AddPath($star, $false)
  $shBrush = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(46, 4, 20, 34))
  $shM = New-Object System.Drawing.Drawing2D.Matrix
  $shM.Translate(0, 5)
  $shadow.Transform($shM)
  $g.FillPath($shBrush, $shadow)
  $shBrush.Dispose(); $shM.Dispose(); $shadow.Dispose()

  $ink = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(255, 7, 25, 42))
  $g.FillPath($ink, $star)
  $ink.Dispose(); $star.Dispose()
  $path.Dispose()
  $g.Dispose()
  return $bmp
}

# PNG 512 para janela/electron-builder
$big = New-MerlinBitmap 256
$png512 = New-Object System.Drawing.Bitmap 512, 512, ([System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
$g2 = [System.Drawing.Graphics]::FromImage($png512)
$g2.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
$g2.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
$g2.Clear([System.Drawing.Color]::Transparent)
$g2.DrawImage($big, 0, 0, 512, 512)
$g2.Dispose()
$pngPath = Join-Path $build 'icon.png'
$png512.Save($pngPath, [System.Drawing.Imaging.ImageFormat]::Png)
$png512.Dispose()
$big.Dispose()

# ICO multi-tamanho com PNG comprimido em cada entrada
$sizes = @(16, 24, 32, 48, 64, 128, 256)
$frames = @()
foreach ($s in $sizes) {
  $b = New-MerlinBitmap $s
  $ms = New-Object System.IO.MemoryStream
  $b.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
  $frames += ,@($s, $ms.ToArray())
  $ms.Dispose(); $b.Dispose()
}

$icoPath = Join-Path $build 'icon.ico'
$fs = [System.IO.File]::Create($icoPath)
$bw = New-Object System.IO.BinaryWriter $fs
$bw.Write([uint16]0)                 # reserved
$bw.Write([uint16]1)                 # type = icon
$bw.Write([uint16]$frames.Count)
$offset = 6 + 16 * $frames.Count
foreach ($f in $frames) {
  $s = [int]$f[0]; $data = [byte[]]$f[1]
  $bw.Write([byte]($(if ($s -ge 256) { 0 } else { $s })))
  $bw.Write([byte]($(if ($s -ge 256) { 0 } else { $s })))
  $bw.Write([byte]0)                 # palette
  $bw.Write([byte]0)                 # reserved
  $bw.Write([uint16]1)               # planes
  $bw.Write([uint16]32)              # bpp
  $bw.Write([uint32]$data.Length)
  $bw.Write([uint32]$offset)
  $offset += $data.Length
}
foreach ($f in $frames) { $bw.Write([byte[]]$f[1]) }
$bw.Flush(); $bw.Dispose(); $fs.Dispose()

"icon ok: $icoPath ($((Get-Item $icoPath).Length) bytes), $pngPath ($((Get-Item $pngPath).Length) bytes)"

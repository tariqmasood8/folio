# Generates public\icon.ico (16-256 px) with System.Drawing.
$ErrorActionPreference = 'Stop'
$ico = Join-Path (Split-Path $PSScriptRoot) 'public\icon.ico'
# --- build a .ico from scratch with System.Drawing
Add-Type -AssemblyName System.Drawing
$sizes = 16, 32, 48, 256
$pngs = foreach ($s in $sizes) {
  $bmp = New-Object System.Drawing.Bitmap $s, $s
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = 'AntiAlias'; $g.TextRenderingHint = 'AntiAliasGridFit'
  $r = [Math]::Max(2, [int]($s * 0.22))
  $gp = New-Object System.Drawing.Drawing2D.GraphicsPath
  $gp.AddArc(0, 0, $r * 2, $r * 2, 180, 90); $gp.AddArc($s - $r * 2 - 1, 0, $r * 2, $r * 2, 270, 90)
  $gp.AddArc($s - $r * 2 - 1, $s - $r * 2 - 1, $r * 2, $r * 2, 0, 90); $gp.AddArc(0, $s - $r * 2 - 1, $r * 2, $r * 2, 90, 90); $gp.CloseFigure()
  $g.FillPath((New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(59, 91, 219))), $gp)
  $font = New-Object System.Drawing.Font 'Georgia', ([single]($s * 0.66)), ([System.Drawing.FontStyle]::Italic), ([System.Drawing.GraphicsUnit]::Pixel)
  $sf = New-Object System.Drawing.StringFormat; $sf.Alignment = 'Center'; $sf.LineAlignment = 'Center'
  $g.DrawString('F', $font, [System.Drawing.Brushes]::White, (New-Object System.Drawing.RectangleF ([single](-$s * 0.04)), ([single]($s * 0.04)), $s, $s), $sf)
  if ($s -ge 32) {
    $c = $s * 0.78; $k = $s * 0.12
    $pts = @((New-Object System.Drawing.PointF $c, ($c - $k - $k)), (New-Object System.Drawing.PointF ($c + $k * 0.35), ($c - $k - $k * 0.35)),
             (New-Object System.Drawing.PointF ($c + $k), ($c - $k)), (New-Object System.Drawing.PointF ($c + $k * 0.35), ($c - $k + $k * 0.35)),
             (New-Object System.Drawing.PointF $c, $c), (New-Object System.Drawing.PointF ($c - $k * 0.35), ($c - $k + $k * 0.35)),
             (New-Object System.Drawing.PointF ($c - $k), ($c - $k)), (New-Object System.Drawing.PointF ($c - $k * 0.35), ($c - $k - $k * 0.35)))
    $pts = $pts | ForEach-Object { New-Object System.Drawing.PointF $_.X, ($_.Y - $s * 0.5) }
    $g.FillPolygon((New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(255, 212, 59))), [System.Drawing.PointF[]]$pts)
  }
  $g.Dispose()
  $ms = New-Object System.IO.MemoryStream; $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png); $bmp.Dispose()
  , $ms.ToArray()
}
$fs = [System.IO.File]::Create($ico); $bw = New-Object System.IO.BinaryWriter $fs
$bw.Write([uint16]0); $bw.Write([uint16]1); $bw.Write([uint16]$sizes.Count)
$offset = 6 + 16 * $sizes.Count
for ($i = 0; $i -lt $sizes.Count; $i++) {
  $s = $sizes[$i]; $b = if ($s -ge 256) { 0 } else { $s }
  $bw.Write([byte]$b); $bw.Write([byte]$b); $bw.Write([byte]0); $bw.Write([byte]0)
  $bw.Write([uint16]1); $bw.Write([uint16]32); $bw.Write([uint32]$pngs[$i].Length); $bw.Write([uint32]$offset)
  $offset += $pngs[$i].Length
}
foreach ($p in $pngs) { $bw.Write($p) }
$bw.Close()
Write-Host "Wrote $ico"


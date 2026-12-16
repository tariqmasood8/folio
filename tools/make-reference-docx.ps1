# Builds assets\reference.docx: Pandoc's default reference.docx with Folio's academic styles
# (tools\reference-styles.xml) and an A4 page with 1-inch margins.
# Usage: pwsh -File tools\make-reference-docx.ps1   (needs pandoc)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$out = Join-Path $root 'assets\reference.docx'
New-Item -ItemType Directory -Force (Split-Path $out) | Out-Null
if (Test-Path $out) { Remove-Item $out -Force }
Push-Location (Split-Path $out)
try { pandoc -o reference.docx --print-default-data-file reference.docx } finally { Pop-Location }
if (-not (Test-Path $out)) { throw 'pandoc could not write the default reference.docx' }

Add-Type -AssemblyName System.IO.Compression
$utf8 = New-Object System.Text.UTF8Encoding($false)
$fs = [System.IO.File]::Open($out, 'Open', 'ReadWrite')
$zip = New-Object System.IO.Compression.ZipArchive($fs, [System.IO.Compression.ZipArchiveMode]::Update)
function Replace-Entry($name, $text) {
  $e = $zip.GetEntry($name); if ($e) { $e.Delete() }
  $e = $zip.CreateEntry($name)
  $w = New-Object System.IO.StreamWriter($e.Open(), $utf8); $w.Write($text); $w.Close()
}
function Read-Entry($name) {
  $r = New-Object System.IO.StreamReader($zip.GetEntry($name).Open()); $t = $r.ReadToEnd(); $r.Close(); return $t
}
Replace-Entry 'word/styles.xml' ([System.IO.File]::ReadAllText((Join-Path $PSScriptRoot 'reference-styles.xml')))
# A4 page, 1 inch margins
$doc = Read-Entry 'word/document.xml'
$i = $doc.LastIndexOf('</w:sectPr>')
$doc = $doc.Substring(0, $i) + '<w:pgSz w:w="11906" w:h="16838" /><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="708" w:footer="708" w:gutter="0" />' + $doc.Substring($i)
Replace-Entry 'word/document.xml' $doc
$zip.Dispose(); $fs.Dispose()
Get-Item $out | Select-Object FullName, Length

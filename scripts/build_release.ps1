param(
  [string]$Version = "26.0.1"
)

$ErrorActionPreference = "Stop"

$RootDir = Split-Path -Parent $PSScriptRoot
$ExtDir = Join-Path $RootDir "extension"
$DistDir = Join-Path $RootDir "dist"
$StageDir = Join-Path $DistDir "Appointment-Badshah"
$ZipPath = Join-Path $DistDir "Appointment-Badshah-v$Version.zip"

if (-not (Test-Path $ExtDir)) {
  throw "Extension directory not found: $ExtDir"
}

if (Test-Path $DistDir) {
  Remove-Item -Recurse -Force $DistDir
}
New-Item -ItemType Directory -Force -Path $StageDir | Out-Null

# Copy only extension files (explicitly excluding admin-local, secrets, git, scripts)
$ExcludeNames = @(
  ".git", ".github", ".gitignore", ".env", ".dev.vars",
  "wrangler.toml", "schema.sql", "admin-local", "worker-api",
  "scripts", "dist", "node_modules", "*.map", "*.bak", "*.tmp"
)

Get-ChildItem -Path $ExtDir -Force | Where-Object {
  $name = $_.Name
  $skip = $false
  foreach ($pat in $ExcludeNames) {
    if ($name -like $pat) { $skip = $true; break }
  }
  -not $skip
} | ForEach-Object {
  Copy-Item -Path $_.FullName -Destination $StageDir -Recurse -Force
}

# Optional: Obfuscate/minify JS if javascript-obfuscator is installed globally or in project
$ObfuscatorCmd = Get-Command "javascript-obfuscator" -ErrorAction SilentlyContinue
if ($ObfuscatorCmd) {
  Get-ChildItem -Path $StageDir -Filter "*.js" -Recurse | ForEach-Object {
    $jsFile = $_.FullName
    $tmpOut = "$jsFile.obf.js"
    & javascript-obfuscator $jsFile --output $tmpOut `
      --compact true `
      --control-flow-flattening false `
      --string-array true `
      --string-array-encoding "base64" `
      --target "browser" | Out-Null
    if (Test-Path $tmpOut) {
      Move-Item -Force $tmpOut $jsFile
    }
  }
}

# Sync manifest version
$ManifestPath = Join-Path $StageDir "manifest.json"
if (Test-Path $ManifestPath) {
  $manifest = Get-Content $ManifestPath -Raw | ConvertFrom-Json
  $manifest.version = $Version
  ($manifest | ConvertTo-Json -Depth 10) | Set-Content -Path $ManifestPath -Encoding UTF8
}

# Create clean release ZIP without admin or secret files
if (Test-Path $ZipPath) {
  Remove-Item -Force $ZipPath
}
Compress-Archive -Path (Join-Path $StageDir "*") -DestinationPath $ZipPath -Force

# Remove staging folder so dist only keeps the release ZIP
Remove-Item -Recurse -Force $StageDir

Write-Host "Release built cleanly: $ZipPath" -ForegroundColor Green

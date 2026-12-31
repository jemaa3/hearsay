# Usage: powershell -ExecutionPolicy Bypass -File scripts\deploy.ps1 -Org your-org-slug
param([Parameter(Mandatory)][string]$Org, [string]$Sprite = 'hearsay')
$root = Split-Path $PSScriptRoot
$tar = Join-Path $env:TEMP 'hearsay.tar.gz'
function Step($what) { if ($LASTEXITCODE -ne 0) { throw "$what failed. The message above says why." } }
& "$env:SystemRoot\System32\tar.exe" -czf $tar -C $root --exclude=data --exclude=.git --exclude=.claude --exclude=node_modules .
Step 'Packing'
$list = (& fly sprites list -o $Org | Out-String); Step 'Reading your Sprites'
if ($list -notmatch "(?m)(^|\s)$([regex]::Escape($Sprite))(\s|$)") { & fly sprites create -o $Org $Sprite --skip-console; Step 'Creating the Sprite' }
& fly sprites file push -o $Org -s $Sprite $tar /tmp/hearsay.tar.gz; Step 'Uploading'
& fly sprites file push -o $Org -s $Sprite (Join-Path $PSScriptRoot 'on-sprite.sh') /tmp/on-sprite.sh; Step 'Uploading'
& fly sprites exec -o $Org -s $Sprite --timeout 5m -- sh /tmp/on-sprite.sh; Step 'Starting Hearsay'
Write-Host "`nStill private. To open it to everyone, run:"
Write-Host "fly sprites config update -o $Org $Sprite --url-auth public"
Write-Host "To see its address, run:"
Write-Host "fly sprites url -o $Org $Sprite"

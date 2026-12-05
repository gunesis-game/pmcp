$ErrorActionPreference = 'Stop'
$manifest = Get-Content -LiteralPath (Join-Path $PSScriptRoot '../../package.json') -Raw | ConvertFrom-Json
$version = $manifest.engines.node
if ($version -cnotmatch '^\d+\.\d+\.\d+$') { throw 'Node version pin unavailable.' }
$base = "https://nodejs.org/dist/v$version/"
$folder = "node-v$version-win-x64"
$name = "$folder.zip"
$dir = Join-Path $env:RUNNER_TEMP 'pmcp-windows-node'
$null = New-Item -ItemType Directory -Path $dir
Invoke-WebRequest -Uri ($base + 'SHASUMS256.txt') -OutFile (Join-Path $dir 'SHASUMS256.txt')
$matches = @(Get-Content (Join-Path $dir 'SHASUMS256.txt') | Where-Object { $_ -match ('^[a-f0-9]{64}  ' + [regex]::Escape($name) + '$') })
if ($matches.Count -ne 1) { throw 'Node checksum unavailable.' }
$expected = $matches[0].Substring(0,64)
$archive = Join-Path $dir $name
Invoke-WebRequest -Uri ($base + $name) -OutFile $archive
if ((Get-FileHash -Algorithm SHA256 $archive).Hash.ToLowerInvariant() -cne $expected) { throw 'Node checksum mismatch.' }
Expand-Archive -LiteralPath $archive -DestinationPath $dir
Join-Path $dir $folder | Out-File -FilePath $env:GITHUB_PATH -Encoding utf8 -Append

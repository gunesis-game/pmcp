$ErrorActionPreference = 'Stop'
# Installs the pinned Node.js release on a Windows x64 runner. The archive is
# kept in PMCP_TOOLCHAIN_CACHE (restored by actions/cache) so a warm run skips
# the download; it is checked against the published checksum on every run.
$manifest = Get-Content -LiteralPath (Join-Path $PSScriptRoot '../../package.json') -Raw | ConvertFrom-Json
$version = $manifest.engines.node
if ($version -cnotmatch '^\d+\.\d+\.\d+$') { throw 'Node version pin unavailable.' }
$base = "https://nodejs.org/dist/v$version/"
$folder = "node-v$version-win-x64"
$name = "$folder.zip"
$cache = if ($env:PMCP_TOOLCHAIN_CACHE) { $env:PMCP_TOOLCHAIN_CACHE } else { Join-Path $env:RUNNER_TEMP 'pmcp-toolchain' }
$null = New-Item -ItemType Directory -Force -Path $cache
$sums = Join-Path $cache "SHASUMS256-$version.txt"
Invoke-WebRequest -Uri ($base + 'SHASUMS256.txt') -OutFile $sums
$lines = @(Get-Content $sums | Where-Object { $_ -match ('^[a-f0-9]{64}  ' + [regex]::Escape($name) + '$') })
if ($lines.Count -ne 1) { throw 'Node checksum unavailable.' }
$expected = $lines[0].Substring(0,64)
$archive = Join-Path $cache $name
$verified = { (Test-Path -LiteralPath $archive) -and (Get-FileHash -Algorithm SHA256 $archive).Hash.ToLowerInvariant() -ceq $expected }
if (-not (& $verified)) { Invoke-WebRequest -Uri ($base + $name) -OutFile $archive }
if (-not (& $verified)) { throw 'Node checksum mismatch.' }
$dir = Join-Path $env:RUNNER_TEMP 'pmcp-windows-node'
Expand-Archive -LiteralPath $archive -DestinationPath $dir -Force
if ((& (Join-Path $dir "$folder/node.exe") --version) -cne "v$version") { throw 'Node version mismatch.' }
Join-Path $dir $folder | Out-File -FilePath $env:GITHUB_PATH -Encoding utf8 -Append

$ErrorActionPreference = 'Stop'
$manifest = Get-Content -LiteralPath (Join-Path $PSScriptRoot '../../package.json') -Raw | ConvertFrom-Json
if ((node --version) -cne ('v' + $manifest.engines.node)) { throw 'Node version mismatch.' }
if ((git rev-parse HEAD) -cne $env:GITHUB_SHA) { throw 'Checkout mismatch.' }
$current = gh api "repos/$env:GITHUB_REPOSITORY/git/ref/heads/main" --jq .object.sha
if ($LASTEXITCODE -ne 0 -or $current -cne $env:GITHUB_SHA) { throw 'Main drift.' }

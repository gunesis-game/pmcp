# Shared owned-browser destruction boundary. No provider operations or credential input.
function Stop-OwnedProcessTree([Diagnostics.Process]$Process) {
    if ($Process.HasExited) { return }
    try {
        $Process.Kill($true)
    } catch [InvalidOperationException] {
        if (-not $Process.HasExited) { throw }
    }
    if (-not $Process.WaitForExit(5000)) { throw 'Owned process did not exit.' }
}
function Remove-OwnedChromeProfile([string]$Profile) {
    if ([string]::IsNullOrWhiteSpace($Profile) -or
        [IO.Path]::GetFileName($Profile) -cnotmatch '^pmcp-(synthetic|e2e-oauth2)-[a-f0-9]{32}$' -or
        [IO.Path]::GetDirectoryName([IO.Path]::GetFullPath($Profile)).TrimEnd('\') -ine
            [IO.Path]::GetTempPath().TrimEnd('\')) { throw 'Unowned browser profile.' }
    # A failed session creation can leave Chrome running even after
    # ChromeDriver exits. Match only this run's unique profile.
    $escaped = [regex]::Escape($profile)
    $profileArgument = '(?i)(?:^|\s)(?:"--user-data-dir=' + $escaped +
        '"|--user-data-dir="' + $escaped + '"|--user-data-dir=' + $escaped + ')(?=\s|$)'
    $owned = @(Get-CimInstance Win32_Process -Filter "Name = 'chrome.exe'" |
        Where-Object { $_.CommandLine -match $profileArgument })
    foreach ($entry in $owned) {
        $process = Get-Process -Id $entry.ProcessId -ErrorAction SilentlyContinue
        if ($process) { Stop-OwnedProcessTree $process }
    }
    if (@(Get-CimInstance Win32_Process -Filter "Name = 'chrome.exe'" |
        Where-Object { $_.CommandLine -match $profileArgument }).Count -ne 0) {
        throw 'Owned Chrome processes remain after cleanup.'
    }
    if (Test-Path -LiteralPath $profile) {
        Remove-Item -LiteralPath $profile -Recurse -Force
    }
    if (Test-Path -LiteralPath $Profile) { throw 'Owned browser profile remains.' }
}

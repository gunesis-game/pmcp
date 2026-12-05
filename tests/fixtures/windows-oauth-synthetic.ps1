# Synthetic callback acceptance using the hosted Windows image's ChromeDriver.
function Invoke-Driver($Stage, $Path, $Method = 'Get', $Body = $null,
                       [int]$TimeoutSec = 20, [switch]$Quiet) {
    $request = @{ Uri = "http://127.0.0.1:$driverPort$Path"; Method = $Method
                  TimeoutSec = $TimeoutSec; ErrorAction = 'Stop'; NoProxy = $true
                  MaximumRetryCount = 0 }
    if ($null -ne $Body) {
        $request.ContentType = 'application/json'
        $request.Body = ConvertTo-Json -InputObject $Body -Depth 8 -Compress
    }
    $clock = [Diagnostics.Stopwatch]::StartNew()
    if (-not $Quiet) { Write-Host "ChromeDriver ${Stage}: start" }
    try {
        $value = (Invoke-RestMethod @request).value
        if (-not $Quiet) {
            Write-Host "ChromeDriver ${Stage}: complete ($($clock.ElapsedMilliseconds) ms)"
        }
        return $value
    } catch {
        if (-not $Quiet) {
            Write-Host "ChromeDriver ${Stage}: failed ($($clock.ElapsedMilliseconds) ms; $($_.Exception.GetType().Name))"
        }
        throw "ChromeDriver $Stage failed."
    }
}

function Stop-OwnedProcessTree([Diagnostics.Process]$Process) {
    if ($Process.HasExited) { return }
    try {
        $Process.Kill($true)
    } catch [InvalidOperationException] {
        if (-not $Process.HasExited) { throw }
    }
    if (-not $Process.WaitForExit(5000)) { throw 'Owned process did not exit.' }
}
$ErrorActionPreference = 'Stop'
$driverFile = Join-Path $env:CHROMEWEBDRIVER 'chromedriver.exe'
$portProbe = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, 0)
try {
    $portProbe.Start()
    $driverPort = $portProbe.LocalEndpoint.Port
} finally {
    $portProbe.Stop()
}
$driver = $null
$session = $null
$worker = $null
$profile = Join-Path ([IO.Path]::GetTempPath()) ("pmcp-synthetic-" + [guid]::NewGuid().ToString('N'))
try {
    $null = New-Item -ItemType Directory -Path $profile
    $driver = Start-Process -FilePath $driverFile -ArgumentList "--port=$driverPort" -PassThru
    $ready = $false
    $readiness = [Diagnostics.Stopwatch]::StartNew()
    Write-Host 'ChromeDriver readiness: start'
    for ($attempt = 0; $attempt -lt 40 -and -not $driver.HasExited -and
         $readiness.Elapsed.TotalSeconds -lt 20; $attempt++) {
        try { $ready = (Invoke-Driver 'readiness' '/status' -TimeoutSec 1 -Quiet).ready } catch {}
        if ($ready) { break }
        Start-Sleep -Milliseconds 100
    }
    if (-not $ready) {
        Write-Host "ChromeDriver readiness: failed ($($readiness.ElapsedMilliseconds) ms)"
        throw 'ChromeDriver did not become ready.'
    }
    Write-Host "ChromeDriver readiness: complete ($($readiness.ElapsedMilliseconds) ms)"
    $session = (Invoke-Driver 'create-session' '/session' 'Post' @{
        capabilities = @{ alwaysMatch = @{ browserName = 'chrome'
            'goog:chromeOptions' = @{ args = @('--headless', '--disable-background-networking',
                '--disable-sync', '--no-first-run', '--proxy-server=http://127.0.0.1:1',
                "--user-data-dir=$profile") } }
        }
    }).sessionId
    if (-not $session) { throw 'ChromeDriver did not create a session.' }
    $null = Invoke-Driver 'set-timeouts' "/session/$session/timeouts" 'Post' @{ pageLoad = 15000 }
    $worker = Start-Job -ScriptBlock {
        $ErrorActionPreference = 'Stop'
        $listener = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, 0)
        try {
            $listener.Start()
            $port = $listener.LocalEndpoint.Port
            $state = [guid]::NewGuid().ToString('N')
            $code = 'synthetic-code'
            $sawRejectedState = $false
            $accepted = $false
            $completed = $false
            $clock = [Diagnostics.Stopwatch]::StartNew()
            "OPEN http://127.0.0.1:$port/start"
            while (-not $completed -and $clock.Elapsed.TotalSeconds -lt 90) {
                if (-not $listener.Pending()) {
                    Start-Sleep -Milliseconds 25
                    continue
                }
                $client = $listener.AcceptTcpClient()
                try {
                    $client.ReceiveTimeout = 1000
                    $client.SendTimeout = 1000
                    $stream = $client.GetStream()
                    $reader = [IO.StreamReader]::new($stream)
                    try { $request = $reader.ReadLine() } catch { continue }
                    if ($request -notmatch '^GET (/[^ ]*) HTTP/1\.[01]$') { continue }
                    $target = $Matches[1]

                    # Consume local browser headers without printing or storing them.
                    $hostOk = $false
                    try {
                        for ($lineCount = 0; $lineCount -lt 100; $lineCount++) {
                            $line = $reader.ReadLine()
                            if ([string]::IsNullOrEmpty($line)) { break }
                            if ($line -eq "Host: 127.0.0.1:$port") { $hostOk = $true }
                        }
                    } catch { continue }
                    if (-not $hostOk) { continue }

                    $status = '404 Not Found'
                    $location = ''
                    $body = 'Not found.'
                    if ($target -ceq '/start') {
                        $location = '/callback?code=synthetic-code&state=wrong'
                    } elseif ($target -ceq '/callback?code=synthetic-code&state=wrong') {
                        $sawRejectedState = $true
                        $location = '/demo'
                    } elseif ($target -ceq '/demo' -and $sawRejectedState) {
                        $location = "/callback?code=$code&state=$state"
                    } elseif ($target -ceq "/callback?code=$code&state=$state" -and
                              $sawRejectedState -and -not $accepted) {
                        $accepted = $true
                        $state = $null
                        $code = $null
                        $location = '/done'
                        $target = $null
                        $request = $null
                    } elseif ($target -ceq '/done' -and $accepted) {
                        $status = '200 OK'
                        $body = 'PMCP mock callback complete. The address is clean.'
                        $completed = $true
                    }
                    $extra = ''
                    if ($location) {
                        $status = '303 See Other'
                        $extra = "Location: $location`r`n"
                        $body = ''
                    }
                    $response = "HTTP/1.1 $status`r`n"
                    $response += "Cache-Control: no-store`r`nReferrer-Policy: no-referrer`r`n"
                    $response += "Content-Type: text/plain`r`nContent-Length: $($body.Length)`r`n"
                    $response += "$($extra)Connection: close`r`n`r`n$body"
                    $bytes = [Text.Encoding]::ASCII.GetBytes($response)
                    $stream.Write($bytes, 0, $bytes.Length)
                }
                finally { $client.Dispose() }
            }
            if (-not $completed) { throw 'Browser did not reach the clean page within 90 seconds.' }
            'CALLBACK_OK'
        }
        finally { $listener.Stop() }
    }

    $callbackOk = $false
    $opened = $false
    try {
        $wait = [Diagnostics.Stopwatch]::StartNew()
        while (-not $callbackOk -and $wait.Elapsed.TotalSeconds -lt 105) {
            foreach ($message in @(Receive-Job $worker)) {
                if ($message -match '^OPEN (http://127\.0\.0\.1:[0-9]+/start)$' -and -not $opened) {
                    $opened = $true
                    $url = $Matches[1]
                    $null = Invoke-Driver 'navigate' "/session/$session/url" 'Post' @{url = $url}
                    $expected = $url -replace '/start$', '/done'
                    if ((Invoke-Driver 'read-url' "/session/$session/url") -cne $expected) {
                        throw 'Native browser did not reach the clean callback page.'
                    }
                } elseif ($message -ceq 'CALLBACK_OK') {
                    $callbackOk = $true
                } else {
                    throw 'Unexpected message from the callback job.'
                }
            }
            if ($callbackOk) { break }
            if ($worker.State -in @('Completed','Failed','Stopped') -and -not $worker.HasMoreData) {
                # The job can finish between the receive and state checks.
                foreach ($remaining in @(Receive-Job $worker)) {
                    if ($remaining -ceq 'CALLBACK_OK') { $callbackOk = $true }
                }
                if (-not $callbackOk) { throw 'Callback job ended without a clean-page signal.' }
                break
            }
            Start-Sleep -Milliseconds 25
        }
        if (-not $callbackOk) { throw 'No callback completion signal received.' }
        Write-Host 'Wrong state rejected; valid dummy callback consumed and clean page served.'
        Write-Host 'Automatic callback-job signal received; the signal contained no code or state.'

    } finally {
        if ($worker.State -in @('Running','NotStarted','Blocked')) { Stop-Job $worker }
        Remove-Job $worker -Force
    }
} finally {
    try {
        if ($session) { $null = Invoke-Driver 'delete-session' "/session/$session" 'Delete' }
    } finally {
        Write-Host 'ChromeDriver process cleanup: start'
        try {
            if ($driver) { Stop-OwnedProcessTree $driver }
        } finally {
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
        }
        Write-Host 'ChromeDriver process cleanup: complete'
    }
}
Write-Host 'SYNTHETIC PASS: Windows native browser and PowerShell callback handoff'

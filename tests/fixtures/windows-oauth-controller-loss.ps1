# Synthetic only. Exercise cleanup from a process that survives controller termination.
$ErrorActionPreference = 'Stop'
$provider = Start-Job -ScriptBlock {
    $ErrorActionPreference = 'Stop'
    $listener = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, 0)
    try {
        $listener.Start()
        $port = $listener.LocalEndpoint.Port
        "PORT $port"
        $clock = [Diagnostics.Stopwatch]::StartNew()
        foreach ($expected in @('initial', 'cleanup')) {
            while (-not $listener.Pending()) {
                if ($clock.Elapsed.TotalSeconds -gt 25) { throw 'Mock provider deadline exceeded.' }
                Start-Sleep -Milliseconds 20
            }
            $client = $listener.AcceptTcpClient()
            try {
                $client.ReceiveTimeout = 2000
                $stream = $client.GetStream()
                $reader = [IO.StreamReader]::new($stream)
                if ($reader.ReadLine() -cne "POST /$expected HTTP/1.1") {
                    throw 'Unexpected mock operation or a repeated initial request.'
                }
                do { $header = $reader.ReadLine() } while ($header)
                if ($expected -ceq 'initial') {
                    'INITIAL_APPLIED'
                    # Close the connection without replying, after applying the mock operation.
                } else {
                    $response = "HTTP/1.1 200 OK`r`nContent-Length: 0`r`nConnection: close`r`n`r`n"
                    $bytes = [Text.Encoding]::ASCII.GetBytes($response)
                    $stream.Write($bytes, 0, $bytes.Length)
                    'CLEANUP_APPLIED'
                }
            } finally {
                $client.Dispose()
            }
        }
    } finally {
        $listener.Stop()
    }
}

function Wait-MockEvent([string]$Pattern) {
    $wait = [Diagnostics.Stopwatch]::StartNew()
    do {
        $messages = @(Receive-Job $provider)
        if ($messages.Count -eq 1 -and $messages[0] -cmatch $Pattern) {
            return $messages[0]
        }
        if ($messages.Count -ne 0) { throw 'Unexpected mock provider events.' }
        if ($provider.State -in @('Failed', 'Stopped')) { throw 'Mock provider stopped.' }
        Start-Sleep -Milliseconds 25
    } while ($wait.Elapsed.TotalSeconds -lt 10)
    throw 'Expected mock event was not observed.'
}

$controller = $null
try {
    $portEvent = Wait-MockEvent '^PORT [0-9]+$'
    $origin = 'http://127.0.0.1:' + $portEvent.Substring(5)
    $child = @'
$client = [Net.Sockets.TcpClient]::new('127.0.0.1', __PORT__)
try {
    $client.ReceiveTimeout = 5000
    $stream = $client.GetStream()
    $request = "POST /initial HTTP/1.1`r`nHost: 127.0.0.1:__PORT__`r`nContent-Length: 0`r`nConnection: close`r`n`r`n"
    $bytes = [Text.Encoding]::ASCII.GetBytes($request)
    $stream.Write($bytes, 0, $bytes.Length)
    if ($stream.ReadByte() -ne -1) { throw 'Expected an unacknowledged operation.' }
    # No second request is sent. Stand by for forced interruption.
    Start-Sleep -Seconds 30
} finally {
    $client.Dispose()
}
'@
    $child = $child.Replace('__PORT__', $portEvent.Substring(5))
    $encoded = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($child))
    $childArgs = @('-NoProfile', '-NonInteractive', '-EncodedCommand', $encoded)
    $controller = Start-Process -FilePath (Join-Path $PSHOME 'pwsh.exe') -PassThru -ArgumentList $childArgs
    $null = Wait-MockEvent '^INITIAL_APPLIED$'
    if ($controller.HasExited) { throw 'Controller ended before the intended interruption.' }
    $controller.Kill()
    if (-not $controller.WaitForExit(5000) -or $controller.ExitCode -eq 0) {
        throw 'Controller termination was not observed.'
    }
    $response = Invoke-WebRequest "$origin/cleanup" -Method Post -NoProxy -MaximumRetryCount 0 -TimeoutSec 5
    if ($response.StatusCode -ne 200) { throw 'Independent mock cleanup was not acknowledged.' }
    $null = Wait-MockEvent '^CLEANUP_APPLIED$'
    $null = Wait-Job $provider -Timeout 3
    if ($provider.State -ne 'Completed' -or @(Receive-Job $provider).Count -ne 0) {
        throw 'Mock provider did not finish with exactly one cleanup.'
    }
    Write-Host 'SYNTHETIC PASS: separate process completed cleanup after controller termination and lost reply'
} finally {
    if ($controller -and -not $controller.HasExited) { $controller.Kill() }
    if ($provider.State -in @('Running', 'NotStarted', 'Blocked')) { Stop-Job $provider }
    Remove-Job $provider -Force
}

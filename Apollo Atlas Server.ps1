param([int]$Port = 18777)

$ErrorActionPreference = "Stop"
$appRoot = [IO.Path]::GetFullPath((Split-Path -Parent $MyInvocation.MyCommand.Path))
$rootPrefix = $appRoot.TrimEnd([IO.Path]::DirectorySeparatorChar) + [IO.Path]::DirectorySeparatorChar
$listener = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, $Port)

$mimeTypes = @{
    ".html" = "text/html; charset=utf-8"
    ".js"   = "text/javascript; charset=utf-8"
    ".css"  = "text/css; charset=utf-8"
    ".json" = "application/json; charset=utf-8"
    ".webp" = "image/webp"
    ".png"  = "image/png"
    ".svg"  = "image/svg+xml"
    ".ico"  = "image/x-icon"
    ".txt"  = "text/plain; charset=utf-8"
}

function Send-Response {
    param(
        [IO.Stream]$Stream,
        [int]$StatusCode,
        [string]$StatusText,
        [string]$ContentType,
        [byte[]]$Body,
        [bool]$HeadOnly = $false
    )
    if ($null -eq $Body) { $Body = [byte[]]::new(0) }
    $headers = "HTTP/1.1 $StatusCode $StatusText`r`nContent-Type: $ContentType`r`nContent-Length: $($Body.Length)`r`nConnection: close`r`nX-Content-Type-Options: nosniff`r`n`r`n"
    $headerBytes = [Text.Encoding]::ASCII.GetBytes($headers)
    $Stream.Write($headerBytes, 0, $headerBytes.Length)
    if (-not $HeadOnly -and $Body.Length -gt 0) { $Stream.Write($Body, 0, $Body.Length) }
    $Stream.Flush()
}

try {
    $listener.Start()
    $idleDeadline = [DateTime]::UtcNow.AddMinutes(30)
    while ([DateTime]::UtcNow -lt $idleDeadline) {
        if (-not $listener.Pending()) {
            Start-Sleep -Milliseconds 150
            continue
        }
        $client = $listener.AcceptTcpClient()
        $idleDeadline = [DateTime]::UtcNow.AddMinutes(30)
        try {
            $client.ReceiveTimeout = 5000
            $client.SendTimeout = 10000
            $stream = $client.GetStream()
            $requestBuffer = [byte[]]::new(16384)
            $requestLength = 0
            while ($requestLength -lt $requestBuffer.Length) {
                $read = $stream.Read($requestBuffer, $requestLength, $requestBuffer.Length - $requestLength)
                if ($read -le 0) { break }
                $requestLength += $read
                $requestText = [Text.Encoding]::ASCII.GetString($requestBuffer, 0, $requestLength)
                if ($requestText.Contains("`r`n`r`n")) { break }
            }

            $requestLine = ([Text.Encoding]::ASCII.GetString($requestBuffer, 0, $requestLength) -split "`r`n")[0]
            if ($requestLine -notmatch "^(GET|HEAD)\s+([^\s]+)\s+HTTP/") {
                Send-Response $stream 405 "Method Not Allowed" "text/plain; charset=utf-8" ([Text.Encoding]::UTF8.GetBytes("Method not allowed"))
                continue
            }

            $headOnly = $Matches[1] -eq "HEAD"
            $requestTarget = $Matches[2]
            $requestPath = ($requestTarget -split "\?", 2)[0]
            $relative = [Uri]::UnescapeDataString($requestPath.TrimStart("/"))
            if ([string]::IsNullOrWhiteSpace($relative)) { $relative = "index.html" }
            $relative = $relative.Replace("/", [IO.Path]::DirectorySeparatorChar)
            $filePath = [IO.Path]::GetFullPath([IO.Path]::Combine($appRoot, $relative))

            if (-not $filePath.StartsWith($rootPrefix, [StringComparison]::OrdinalIgnoreCase)) {
                Send-Response $stream 403 "Forbidden" "text/plain; charset=utf-8" ([Text.Encoding]::UTF8.GetBytes("Forbidden")) $headOnly
            } elseif (-not (Test-Path -LiteralPath $filePath -PathType Leaf)) {
                Send-Response $stream 404 "Not Found" "text/plain; charset=utf-8" ([Text.Encoding]::UTF8.GetBytes("Not found")) $headOnly
            } else {
                $body = [IO.File]::ReadAllBytes($filePath)
                $extension = [IO.Path]::GetExtension($filePath).ToLowerInvariant()
                $contentType = if ($mimeTypes.ContainsKey($extension)) { $mimeTypes[$extension] } else { "application/octet-stream" }
                Send-Response $stream 200 "OK" $contentType $body $headOnly
            }
        } catch {
            try { Send-Response $stream 500 "Internal Server Error" "text/plain; charset=utf-8" ([Text.Encoding]::UTF8.GetBytes("Server error")) } catch {}
        } finally {
            $client.Close()
        }
    }
} finally {
    $listener.Stop()
}

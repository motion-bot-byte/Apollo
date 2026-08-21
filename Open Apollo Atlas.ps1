$ErrorActionPreference = "Stop"
$appRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$errorLog = Join-Path $appRoot "Last Launch Error.txt"
trap {
    $details = ($_ | Out-String)
    [IO.File]::WriteAllText($errorLog, $details)
    try {
        Add-Type -AssemblyName System.Windows.Forms
        [Windows.Forms.MessageBox]::Show(
            "Apollo Atlas could not open. I saved the exact error to:`n$errorLog",
            "Apollo Atlas",
            [Windows.Forms.MessageBoxButtons]::OK,
            [Windows.Forms.MessageBoxIcon]::Error
        ) | Out-Null
    } catch {}
    exit 1
}
$serverScript = Join-Path $appRoot "Apollo Atlas Server.ps1"
$port = 18777
$appUrl = "http://127.0.0.1:$port/"
$powershellExe = Join-Path $env:SystemRoot "System32\WindowsPowerShell\v1.0\powershell.exe"

$serverReady = $false
try {
    $response = Invoke-WebRequest -Uri $appUrl -UseBasicParsing -TimeoutSec 1
    $serverReady = $response.StatusCode -eq 200
} catch {}

if (-not $serverReady) {
    Start-Process -FilePath $powershellExe -WindowStyle Hidden -ArgumentList @(
        "-NoProfile",
        "-ExecutionPolicy", "Bypass",
        "-File", "`"$serverScript`"",
        "-Port", $port
    )
    for ($attempt = 0; $attempt -lt 30 -and -not $serverReady; $attempt++) {
        Start-Sleep -Milliseconds 100
        try {
            $response = Invoke-WebRequest -Uri $appUrl -UseBasicParsing -TimeoutSec 1
            $serverReady = $response.StatusCode -eq 200
        } catch {}
    }
}

if (-not $serverReady) {
    throw "Apollo Atlas could not start its local read-only web server."
}

$edgeCandidates = @(
    @(
        (Join-Path ${env:ProgramFiles(x86)} "Microsoft\Edge\Application\msedge.exe"),
        (Join-Path $env:ProgramFiles "Microsoft\Edge\Application\msedge.exe"),
        (Join-Path $env:LOCALAPPDATA "Microsoft\Edge\Application\msedge.exe")
    ) | Where-Object { $_ -and (Test-Path -LiteralPath $_) }
)

if ($edgeCandidates.Count -gt 0) {
    Start-Process -FilePath $edgeCandidates[0] -ArgumentList @("--app=$appUrl", "--start-maximized")
} else {
    Start-Process $appUrl
}

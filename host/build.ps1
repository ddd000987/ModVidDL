param([string]$Version = "0.1.0", [string]$Tags = "")

$ErrorActionPreference = "Stop"
Push-Location -LiteralPath $PSScriptRoot
try {
    $ldflags = "-s -w -H windowsgui -X modviddl/host/internal/buildinfo.Version=$Version"
    $buildArgs = @("build", "-trimpath", "-ldflags", $ldflags, "-o", "build/modviddl-host.exe")
    if ($Tags) {
        $buildArgs += @("-tags", $Tags)
    }
    go @buildArgs ./cmd/modviddl-host
    if ($LASTEXITCODE -ne 0) {
        throw "go build failed with exit code $LASTEXITCODE"
    }
    if ((Get-Item -LiteralPath build/modviddl-host.exe).Length -ge 8MB) {
        throw "modviddl-host.exe must be smaller than 8 MB"
    }
} finally {
    Pop-Location
}

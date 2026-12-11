param([string]$Version = "0.1.0", [string]$Tags = "")

$ErrorActionPreference = "Stop"
Push-Location -LiteralPath $PSScriptRoot
try {
    # Embed the manifest (Common Controls v6 for the setup wizard, DPI
    # awareness), the icon and the version resource. The .syso is generated
    # per build and not committed.
    $numeric = ($Version -split '[-+]')[0]
    $winres = @("run", "github.com/tc-hib/go-winres@v0.3.3", "make", "--in", "winres/winres.json",
        "--arch", "amd64", "--out", "cmd/modviddl-host/rsrc",
        "--product-version", "$numeric.0", "--file-version", "$numeric.0")
    go @winres
    if ($LASTEXITCODE -ne 0) {
        throw "go-winres failed with exit code $LASTEXITCODE"
    }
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

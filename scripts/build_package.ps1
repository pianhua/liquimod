param(
    [switch]$SkipFrontend,
    [string]$OutputRoot = ""
)

$ErrorActionPreference = "Stop"
$rootDir = Split-Path -Parent $PSScriptRoot
$appDir = Join-Path $rootDir "app"
$tauriConfig = Get-Content -LiteralPath (Join-Path $appDir "src-tauri\tauri.conf.json") -Raw | ConvertFrom-Json
$version = $tauriConfig.version
$package = Get-Content -LiteralPath (Join-Path $appDir "package.json") -Raw | ConvertFrom-Json
$lockPath = Join-Path $appDir "package-lock.json"
$lockedVersion = & node -p "const lock = require(process.argv[1]); lock.version === lock.packages[''].version ? lock.version : ''" $lockPath
if ($LASTEXITCODE -ne 0) { throw "Failed to read the npm lockfile." }
if ($version -notmatch '^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$' -or
    $version -cne $package.version -or $version -cne $lockedVersion) {
    throw "Tauri, npm and the npm lockfile must declare the same release version."
}
if ($env:GITHUB_REF_TYPE -eq "tag" -and $env:GITHUB_REF_NAME -cne "v$version") {
    throw "Release tag $env:GITHUB_REF_NAME does not match v$version."
}

$liveDistRoot = [IO.Path]::GetFullPath((Join-Path $rootDir "dist")).TrimEnd('\', '/')
if ([string]::IsNullOrWhiteSpace($OutputRoot)) {
    $OutputRoot = Join-Path $rootDir "dist-staging\run-$([guid]::NewGuid().ToString('N'))"
}
$distRoot = [IO.Path]::GetFullPath($OutputRoot).TrimEnd('\', '/')
if ($distRoot.Equals($liveDistRoot, [StringComparison]::OrdinalIgnoreCase) -or
    $distRoot.StartsWith("$liveDistRoot\", [StringComparison]::OrdinalIgnoreCase)) {
    throw "OutputRoot must not be the live dist directory: $distRoot"
}
if (Test-Path -LiteralPath $distRoot) {
    throw "OutputRoot already exists; choose a fresh staging directory: $distRoot"
}

function Get-Sha256([string]$Path) {
    $sha = [Security.Cryptography.SHA256]::Create()
    try {
        $file = [IO.File]::OpenRead($Path)
        try {
            return [BitConverter]::ToString($sha.ComputeHash($file)).Replace("-", "")
        } finally {
            $file.Dispose()
        }
    } finally {
        $sha.Dispose()
    }
}

$releaseDir = Join-Path $rootDir "target\release"
$lockText = Get-Content -LiteralPath (Join-Path $rootDir "Cargo.lock") -Raw
foreach ($crate in @("liquimod-app", "liquimod-cli", "liquimod-core", "liquimod-refresh-helper")) {
    $entryPattern = '(?m)^name = "' + $crate + '"\r?\nversion = "' + [regex]::Escape($version) + '"\r?$'
    if ($lockText -cnotmatch $entryPattern) {
        throw "Cargo.lock version for $crate does not match $version."
    }
}
$changelog = Join-Path $rootDir "CHANGELOG.md"
if ((Get-Content -LiteralPath $changelog -Raw) -cnotmatch ('(?m)^## \[' + [regex]::Escape($version) + '\]')) {
    throw "CHANGELOG.md is missing the entry for $version."
}

$builtinPackages = Join-Path $rootDir "assets\builtin-core\Packages"
foreach ($relativePath in @(
    "SRMI\Manifest.json", "SRMI\d3dx.ini",
    "XXMI\Manifest.json", "XXMI\3dmloader.dll", "XXMI\d3d11.dll",
    "GIMI\Manifest.json", "GIMI\d3dx.ini", "GIMI\Core\GIMI\main.ini"
)) {
    if (-not (Test-Path -LiteralPath (Join-Path $builtinPackages $relativePath) -PathType Leaf)) {
        throw "Required bundled runtime file is missing: $relativePath"
    }
}

Push-Location $rootDir
try {
    cargo build --locked --release -p liquimod-refresh-helper
    if ($LASTEXITCODE -ne 0) { throw "Refresh helper build failed with exit code $LASTEXITCODE." }
} finally {
    Pop-Location
}

$installerName = "$($tauriConfig.productName)_${version}_x64-setup.exe"
$installer = Join-Path $releaseDir "bundle\nsis\$installerName"
$bundleArgs = @("tauri", "build", "--bundles", "nsis", "--ci")
$overridePath = $null
Push-Location $appDir
try {
    if ($SkipFrontend) {
        if (-not (Test-Path -LiteralPath "build\index.html" -PathType Leaf)) {
            throw "SkipFrontend requires built frontend assets in app/build."
        }
        $overridePath = Join-Path $env:TEMP "liquimod-tauri-$([guid]::NewGuid().ToString('N')).json"
        '{"build":{"beforeBuildCommand":null}}' | Set-Content -LiteralPath $overridePath -Encoding ascii
        $bundleArgs += @("--config", $overridePath)
    }
    $buildStarted = [DateTime]::UtcNow
    & npx.cmd --no-install @bundleArgs -- --locked
    if ($LASTEXITCODE -ne 0) { throw "Tauri NSIS build failed with exit code $LASTEXITCODE." }
} finally {
    Pop-Location
    if ($overridePath) { Remove-Item -LiteralPath $overridePath -ErrorAction SilentlyContinue }
}
if (-not (Test-Path -LiteralPath $installer -PathType Leaf) -or
    (Get-Item -LiteralPath $installer).LastWriteTimeUtc -lt $buildStarted) {
    throw "The current build did not produce the expected installer: $installer"
}

$packageName = "LiquiMod-Windows-x64"
$distDir = Join-Path $distRoot $packageName
New-Item -ItemType Directory -Path $distDir | Out-Null
foreach ($source in @(
    (Join-Path $releaseDir "$($tauriConfig.mainBinaryName).exe"),
    (Join-Path $releaseDir "liquimod-refresh-helper.exe"),
    (Join-Path $rootDir "LICENSE"),
    (Join-Path $rootDir "README.md"),
    $changelog
)) {
    Copy-Item -LiteralPath $source -Destination $distDir
}
Copy-Item -LiteralPath $builtinPackages -Destination (Join-Path $distDir "Packages") -Recurse

$zipPath = Join-Path $distRoot "$packageName.zip"
Compress-Archive -Path (Join-Path $distDir "*") -DestinationPath $zipPath
$installerPath = Join-Path $distRoot "$packageName-setup.exe"
Copy-Item -LiteralPath $installer -Destination $installerPath
$sums = foreach ($artifact in @($zipPath, $installerPath)) {
    $record = "$(Get-Sha256 $artifact)  $([IO.Path]::GetFileName($artifact))"
    Set-Content -LiteralPath "$artifact.sha256" -Value $record -Encoding ascii
    $record
}
Set-Content -LiteralPath (Join-Path $distRoot "SHA256SUMS.txt") -Value $sums -Encoding ascii
Write-Host "LiquiMod v$version packages staged in $distRoot"

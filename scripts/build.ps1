param([string]$Prefix = "C:/msys64/ucrt64")
$ErrorActionPreference = "Stop"
$originalPath = $env:Path
if (Test-Path -LiteralPath (Join-Path $Prefix 'bin/g++.exe')) { $env:Path = "$Prefix/bin;$originalPath" }
Push-Location (Split-Path -Parent $PSScriptRoot)
try {
    $options = @("-S", ".", "-B", "build", "-G", "Ninja", "-DCMAKE_BUILD_TYPE=Release", "-DCMAKE_PREFIX_PATH=$Prefix")
    if (Test-Path -LiteralPath "build/tools/bin/ninja.exe") {
        $ninja = (Resolve-Path -LiteralPath "build/tools/bin/ninja.exe").Path
        $options += "-DCMAKE_MAKE_PROGRAM=$ninja"
    }
    cmake @options
    if ($LASTEXITCODE) { throw "CMake configure failed" }
    cmake --build build
    if ($LASTEXITCODE) { throw "Build failed" }
    ctest --test-dir build --output-on-failure
    if ($LASTEXITCODE) { throw "Tests failed" }
    node app/package-plugin.mjs
    if ($LASTEXITCODE) { throw "Plugin generation failed" }
} finally {
    $env:Path = $originalPath
    Pop-Location
}

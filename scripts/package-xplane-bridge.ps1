$ErrorActionPreference = 'Stop'
$projectRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$manifest = Join-Path $projectRoot 'xplane-bridge/Cargo.toml'
& cargo build --manifest-path $manifest --release --locked
if ($LASTEXITCODE -ne 0) { throw 'X-Plane bridge build failed.' }
$packageRoot = Join-Path $projectRoot 'xplane-bridge/package/CialloBridge'
$binaryDirectory = Join-Path $packageRoot '64'
New-Item -ItemType Directory -Path $binaryDirectory -Force | Out-Null
$binary = Join-Path $projectRoot 'xplane-bridge/target/release/ciallo_xplane_bridge.dll'
$destination = Join-Path $binaryDirectory 'win.xpl'
Copy-Item -LiteralPath $binary -Destination $destination -Force
Copy-Item -LiteralPath (Join-Path $projectRoot 'xplane-bridge/README.md') -Destination (Join-Path $packageRoot 'README.md') -Force
$hash = (Get-FileHash -LiteralPath $destination -Algorithm SHA256).Hash.ToLowerInvariant()
[IO.File]::WriteAllText((Join-Path $packageRoot 'SHA256SUMS'), "$hash  64/win.xpl`n")
& (Join-Path $PSScriptRoot 'verify-xplane-bridge.ps1') -PluginPath $destination
Write-Output "Plugin package: $packageRoot"

$ErrorActionPreference = 'Stop'
$projectRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
Push-Location $projectRoot
try {
    & pnpm tauri build --no-bundle
    if ($LASTEXITCODE -ne 0) { throw 'Client release build failed.' }
    & (Join-Path $PSScriptRoot 'package-xplane-bridge.ps1')
    & cargo build --manifest-path xplane-bridge/Cargo.toml --example inspect --release --locked
    if ($LASTEXITCODE -ne 0) { throw 'Telemetry inspector build failed.' }

    # Each run gets a new directory; never replace an earlier test distribution.
    $name = 'dual-simulator-preview-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '-' + [Guid]::NewGuid().ToString('N').Substring(0, 8)
    $stage = Join-Path $projectRoot "src-tauri/target/preview/$name"
    New-Item -ItemType Directory -Path $stage | Out-Null
    $files = [ordered]@{
        'ciallo.exe' = 'src-tauri/target/release/ciallo.exe'
        'SimConnect.dll' = 'src-tauri/SimConnect.dll'
        'CialloBridge/64/win.xpl' = 'xplane-bridge/package/CialloBridge/64/win.xpl'
        'CialloBridge/README.md' = 'xplane-bridge/README.md'
        'tools/inspect.exe' = 'xplane-bridge/target/release/examples/inspect.exe'
        'README.md' = 'docs/simulator_preview_readme.md'
        'docs/xplane-aircraft-profiles.md' = 'docs/xplane_aircraft_profiles.md'
    }
    $checksums = foreach ($entry in $files.GetEnumerator()) {
        $destination = Join-Path $stage $entry.Key
        New-Item -ItemType Directory -Path (Split-Path -Parent $destination) -Force | Out-Null
        Copy-Item -LiteralPath (Join-Path $projectRoot $entry.Value) -Destination $destination
        $hash = (Get-FileHash -LiteralPath $destination -Algorithm SHA256).Hash.ToLowerInvariant()
        "$hash  $($entry.Key)"
    }
    [IO.File]::WriteAllLines((Join-Path $stage 'SHA256SUMS'), $checksums, [Text.UTF8Encoding]::new($false))
    & (Join-Path $PSScriptRoot 'verify-xplane-bridge.ps1') -PluginPath (Join-Path $stage 'CialloBridge/64/win.xpl')

    $zipPath = "$stage.zip"
    Compress-Archive -LiteralPath $stage -DestinationPath $zipPath -CompressionLevel Optimal
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $archive = [IO.Compression.ZipFile]::OpenRead($zipPath)
    try {
        foreach ($relative in @($files.Keys) + @('SHA256SUMS')) {
            $entry = $archive.Entries | Where-Object { $_.FullName.Replace('\', '/') -eq "$name/$relative" }
            if (@($entry).Count -ne 1) { throw "Archive entry missing or duplicated: $relative" }
            $stream = $entry.Open()
            $sha = [Security.Cryptography.SHA256]::Create()
            try {
                $actual = [BitConverter]::ToString($sha.ComputeHash($stream)).Replace('-', '').ToLowerInvariant()
            } finally { $sha.Dispose(); $stream.Dispose() }
            $expected = (Get-FileHash -LiteralPath (Join-Path $stage $relative) -Algorithm SHA256).Hash.ToLowerInvariant()
            if ($actual -ne $expected) { throw "Archive checksum mismatch: $relative" }
        }
    } finally { $archive.Dispose() }
    Write-Output "Verified local test distribution: $zipPath"
} finally { Pop-Location }

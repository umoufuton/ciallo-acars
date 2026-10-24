param([string]$PluginPath)
$ErrorActionPreference = 'Stop'
if (-not $PluginPath) {
    $PluginPath = Join-Path $PSScriptRoot '../xplane-bridge/package/CialloBridge/64/win.xpl'
}
$pluginBytes = [IO.File]::ReadAllBytes([IO.Path]::GetFullPath($PluginPath))
function Read-U16([int]$Offset) { [BitConverter]::ToUInt16($pluginBytes, $Offset) }
function Read-U32([int]$Offset) { [BitConverter]::ToUInt32($pluginBytes, $Offset) }
$peOffset = Read-U32 0x3c
if ((Read-U32 $peOffset) -ne 0x4550) { throw 'Not a PE binary.' }
if ((Read-U16 ($peOffset + 4)) -ne 0x8664) { throw 'Plugin must be Windows x64.' }
$sectionCount = Read-U16 ($peOffset + 6)
$optionalSize = Read-U16 ($peOffset + 20)
$optionalOffset = $peOffset + 24
if ((Read-U16 $optionalOffset) -ne 0x20b) { throw 'Expected PE32+ optional header.' }
$sectionOffset = $optionalOffset + $optionalSize
function Convert-Rva([uint32]$Rva) {
    for ($index = 0; $index -lt $sectionCount; $index++) {
        $section = $sectionOffset + 40 * $index
        $virtualSize = Read-U32 ($section + 8)
        $virtualAddress = Read-U32 ($section + 12)
        $rawSize = Read-U32 ($section + 16)
        $rawOffset = Read-U32 ($section + 20)
        if ($Rva -ge $virtualAddress -and $Rva -lt ($virtualAddress + [Math]::Max($virtualSize, $rawSize))) {
            return [int]($rawOffset + $Rva - $virtualAddress)
        }
    }
    throw "Unmapped PE address: $Rva"
}
$exportRva = Read-U32 ($optionalOffset + 112)
$exportOffset = Convert-Rva $exportRva
$nameCount = Read-U32 ($exportOffset + 24)
$nameTable = Convert-Rva (Read-U32 ($exportOffset + 32))
$names = @()
for ($index = 0; $index -lt $nameCount; $index++) {
    $nameOffset = Convert-Rva (Read-U32 ($nameTable + 4 * $index))
    $end = $nameOffset
    while ($end -lt $pluginBytes.Length -and $pluginBytes[$end] -ne 0) { $end++ }
    $names += [Text.Encoding]::ASCII.GetString($pluginBytes, $nameOffset, $end - $nameOffset)
}
$required = @('XPluginStart','XPluginStop','XPluginEnable','XPluginDisable','XPluginReceiveMessage')
foreach ($name in $required) { if ($names -notcontains $name) { throw "Missing SDK entry point: $name" } }
Write-Output "Verified Windows x64 plugin with all five XPLM entry points: $PluginPath"

#Requires -Version 5.1
<#
.SYNOPSIS
  Write a LiquiMod v1 catalog next to a set of user-selected archives.
.DESCRIPTION
  Reads visible ZIP, 7z, and RAR files in one folder only. No network requests,
  unpacking, recursive discovery, or replacement of existing catalog files.
.EXAMPLE
  .\scripts\build_catalog.ps1 -InputDirectory D:\Publish -Game zzz -Title "My collection"
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory)]
    [string] $InputDirectory,

    [Parameter(Mandatory)]
    [ValidateSet('hsr', 'genshin', 'zzz', 'wuwa')]
    [string] $Game,

    [Parameter(Mandatory)]
    [ValidateNotNullOrEmpty()]
    [string] $Title,

    [ValidatePattern('^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,79}\.json$')]
    [string] $OutputName = 'catalog.json'
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$unsafeText = '[\p{Cc}\u061c\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]'
$device = '^(?:con|prn|aux|nul|com[1-9]|lpt[1-9]) *(?:\.|$)'
$Title = $Title.Trim()
if (!$Title -or $Title.Length -gt 80 -or $Title -match $unsafeText) {
    throw 'Choose a visible title up to 80 characters.'
}
if ($OutputName -match $device -or $OutputName -match $unsafeText) {
    throw 'Choose an ordinary JSON file name.'
}
$root = Get-Item -LiteralPath $InputDirectory
if ($root -isnot [IO.DirectoryInfo]) { throw 'InputDirectory must be a folder.' }
for ($dir = $root; $null -ne $dir; $dir = $dir.Parent) {
    if (($dir.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) {
        throw "Refusing to follow a link in the input path: $($dir.FullName)"
    }
}
$output = [IO.Path]::Combine($root.FullName, $OutputName)
if (Test-Path -LiteralPath $output) { throw "Already exists: $output" }

$archives = @(Get-ChildItem -LiteralPath $root.FullName -File |
    Where-Object { $_.Extension -in '.zip', '.7z', '.rar' } |
    Sort-Object -Property Name)
if ($archives.Count -lt 1 -or $archives.Count -gt 500) {
    throw 'Select a folder with 1 to 500 visible ZIP, 7z, or RAR files.'
}

$hashes = [Collections.Generic.HashSet[string]]::new()
$items = foreach ($archive in $archives) {
    $name = $archive.Name
    if (($archive.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) {
        throw "Refusing to publish a linked archive: $name"
    }
    if ($name.StartsWith('.') -or $name.Trim() -cne $name -or $name.Length -gt 100 -or
        $name -match $unsafeText -or $name -match $device -or $name -match '[\\/:<>"|?*]') {
        throw "Invalid or overlong file name: $name"
    }
    $file = [IO.File]::Open($archive.FullName, 'Open', 'Read', 'Read')
    try {
        $bytes = $file.Length
        if ($bytes -lt 1 -or $bytes -gt 2GB) { throw "Size must be 1 byte to 2 GiB: $name" }
        $sha = [Security.Cryptography.SHA256]::Create()
        try {
            $hash = [BitConverter]::ToString($sha.ComputeHash($file)).Replace('-', '').ToLowerInvariant()
        } finally {
            $sha.Dispose()
        }
    } finally {
        $file.Dispose()
    }
    if (!$hashes.Add($hash)) { throw "Duplicate archive contents: $name" }
    [ordered]@{
        title = [IO.Path]::GetFileNameWithoutExtension($name).Trim()
        filename = $name
        url = './' + [Uri]::EscapeDataString($name)
        bytes = $bytes
        sha256 = $hash
    }
}
$catalog = [ordered]@{
    format = 'liquimod.catalog'
    version = 1
    game = $Game.ToLowerInvariant()
    title = $Title
    items = @($items)
}
$json = ConvertTo-Json -InputObject $catalog -Depth 5
$content = [Text.UTF8Encoding]::new($false, $true).GetBytes($json)
if ($content.Length -gt 1MB) { throw 'Catalog exceeds 1 MiB. Split it into smaller folders.' }

# Do not truncate a file that appeared while calculating the hashes.
$stream = [IO.File]::Open($output, 'CreateNew', 'Write', 'None')
try {
    $stream.Write($content, 0, $content.Length)
    $stream.Flush($true)
} finally {
    $stream.Dispose()
}
Write-Output "Wrote $($archives.Count) entries to $output"

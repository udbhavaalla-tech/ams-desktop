param(
    [string]$AppRoot = (Split-Path -Parent $PSScriptRoot),
    [string]$IconPath
)

$ErrorActionPreference = 'Stop'

try {
    $resolvedRoot = (Resolve-Path -LiteralPath $AppRoot).Path
    $targetPath = Join-Path $resolvedRoot 'release\win-unpacked\AMS Desktop.exe'

    if (-not (Test-Path -LiteralPath $targetPath -PathType Leaf)) {
        $packagePath = Join-Path $resolvedRoot 'package.json'
        if (-not (Test-Path -LiteralPath $packagePath -PathType Leaf)) {
            throw "Packaged executable is missing and package.json was not found: $packagePath"
        }

        $package = Get-Content -LiteralPath $packagePath -Raw | ConvertFrom-Json
        $portableArtifactName = $package.build.portable.artifactName
        if (-not $portableArtifactName) {
            throw "Packaged executable is missing and build.portable.artifactName is not configured in $packagePath"
        }

        $portableFileName = ([string]$portableArtifactName).
            Replace('${productName}', [string]$package.build.productName).
            Replace('${version}', [string]$package.version).
            Replace('${ext}', 'exe')

        if ([IO.Path]::GetFileName($portableFileName) -ne $portableFileName -or
            [IO.Path]::GetExtension($portableFileName) -ne '.exe') {
            throw "Configured portable artifact name is not a safe executable filename: $portableFileName"
        }

        $targetPath = Join-Path $resolvedRoot (Join-Path 'release' $portableFileName)
    }

    if (-not (Test-Path -LiteralPath $targetPath -PathType Leaf)) {
        throw "No valid packaged AMS executable was found: $targetPath"
    }

    $targetPath = (Resolve-Path -LiteralPath $targetPath).Path
    if ($IconPath) {
        $iconCandidate = $IconPath
    }
    else {
        $iconCandidate = Join-Path (Split-Path -Parent $PSScriptRoot) 'assets\ams.ico'
    }

    if ([IO.Path]::GetExtension($iconCandidate) -ne '.ico' -or
        -not (Test-Path -LiteralPath $iconCandidate -PathType Leaf)) {
        throw "Icon must point to an existing .ico file: $iconCandidate"
    }
    $shortcutIcon = (Resolve-Path -LiteralPath $iconCandidate).Path

    $desktopPath = [Environment]::GetFolderPath('Desktop')
    if (-not $desktopPath) {
        throw 'Windows did not provide a Desktop folder path.'
    }

    $shortcutName = 'AMS ' + [char]0x2013 + ' Academics Management System'
    $shortcutPath = Join-Path $desktopPath ($shortcutName + '.lnk')
    $shell = New-Object -ComObject WScript.Shell
    $shortcut = $shell.CreateShortcut($shortcutPath)
    $shortcut.TargetPath = $targetPath
    $shortcut.WorkingDirectory = Split-Path -Parent $targetPath
    $shortcut.Description = $shortcutName
    $shortcut.IconLocation = $shortcutIcon
    $shortcut.Save()

    Write-Output "Shortcut: $shortcutPath"
    Write-Output "Target: $targetPath"
    Write-Output "Icon: $shortcutIcon"
}
catch {
    Write-Error "Could not create the AMS desktop shortcut. $($_.Exception.Message)"
    exit 1
}

#Requires -Version 5.1
<#
.SYNOPSIS
    Kite's Windows OS-level domain blocking helper.

.DESCRIPTION
    Kite ships this file outside app.asar and invokes it only after a parent
    unlocks the adult settings. The script re-launches itself with UAC when it
    is not already elevated, validates every hostname, and writes only the
    marked Kite-managed block in the Windows hosts file. Existing entries are
    preserved.

    Modes:
      apply  Read one exact hostname per line from -RequestPath.
      clear  Remove the Kite-managed block.
      status Print the hostnames currently inside the managed block.

    The caller can only influence the hostname list. There is no argument for a
    different hosts path, script, or command.
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [ValidateSet('apply', 'clear', 'status')]
    [string]$Mode,

    [string]$RequestPath = ''
)

$ErrorActionPreference = 'Stop'

$BeginMark = '# BEGIN KITE MANAGED BLOCK'
$EndMark = '# END KITE MANAGED BLOCK'
$MaxDomains = 300
$MaxDomainLength = 253
$CancelledExitCode = 122
$HostsPath = Join-Path $env:SystemRoot 'System32\drivers\etc\hosts'

function Stop-WithError {
    param(
        [Parameter(Mandatory = $true)][string]$Message,
        [int]$Code = 1
    )

    [Console]::Error.WriteLine("kite-block: $Message")
    exit $Code
}

function Test-IsAdministrator {
    $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
    $principal = New-Object Security.Principal.WindowsPrincipal($identity)

    return $principal.IsInRole(
        [Security.Principal.WindowsBuiltInRole]::Administrator
    )
}

function Test-Domain {
    param([string]$Domain)

    if ($Domain.Length -eq 0 -or $Domain.Length -gt $MaxDomainLength) {
        return $false
    }

    if ($Domain -notmatch '^[a-z0-9.-]+$') {
        return $false
    }

    if (
        $Domain.StartsWith('.') -or
        $Domain.EndsWith('.') -or
        $Domain.Contains('..')
    ) {
        return $false
    }

    $labels = $Domain.Split('.')

    if ($labels.Length -lt 2) {
        return $false
    }

    foreach ($label in $labels) {
        if ($label.Length -eq 0 -or $label.Length -gt 63) {
            return $false
        }

        if ($label.StartsWith('-') -or $label.EndsWith('-')) {
            return $false
        }
    }

    $numeric = @($labels | Where-Object { $_ -match '^[0-9]+$' })

    if ($numeric.Count -eq $labels.Count) {
        return $false
    }

    return $true
}

function Read-RequestDomains {
    if ([string]::IsNullOrWhiteSpace($RequestPath)) {
        Stop-WithError 'Falta la lista de dominios.'
    }

    if (-not (Test-Path -LiteralPath $RequestPath -PathType Leaf)) {
        Stop-WithError 'No se encontró la lista de dominios.'
    }

    $domains = New-Object 'System.Collections.Generic.HashSet[string]'

    foreach ($raw in [System.IO.File]::ReadAllLines($RequestPath)) {
        $domain = $raw.Trim().ToLowerInvariant()

        if ($domain.Length -eq 0) {
            continue
        }

        if (-not (Test-Domain $domain)) {
            Stop-WithError "Dominio no válido: $raw"
        }

        [void]$domains.Add($domain)

        if ($domains.Count -gt $MaxDomains) {
            Stop-WithError "No se pueden bloquear más de $MaxDomains dominios."
        }
    }

    return @($domains | Sort-Object)
}

function Read-ManagedDomains {
    $domains = New-Object 'System.Collections.Generic.HashSet[string]'
    $inside = $false

    foreach ($line in [System.IO.File]::ReadAllLines($HostsPath)) {
        $trimmed = $line.Trim()

        if ($trimmed -eq $BeginMark) {
            $inside = $true
            continue
        }

        if ($trimmed -eq $EndMark) {
            $inside = $false
            continue
        }

        if (-not $inside -or $trimmed.Length -eq 0) {
            continue
        }

        if ($trimmed.StartsWith('#')) {
            continue
        }

        $parts = $trimmed -split '\s+'

        if ($parts.Length -lt 2) {
            continue
        }

        $domain = $parts[1].ToLowerInvariant()

        if (Test-Domain $domain) {
            [void]$domains.Add($domain)
        }
    }

    return @($domains | Sort-Object)
}

function Write-HostsBlock {
    param([string[]]$Domains)

    $lines = New-Object 'System.Collections.Generic.List[string]'
    $inside = $false

    foreach ($line in [System.IO.File]::ReadAllLines($HostsPath)) {
        $trimmed = $line.Trim()

        if ($trimmed -eq $BeginMark) {
            $inside = $true
            continue
        }

        if ($trimmed -eq $EndMark) {
            $inside = $false
            continue
        }

        if (-not $inside) {
            $lines.Add($line)
        }
    }

    if ($Domains.Count -gt 0) {
        $lines.Add('')
        $lines.Add($BeginMark)

        foreach ($domain in $Domains) {
            $lines.Add("0.0.0.0 $domain")
            $lines.Add(":: $domain")
        }

        $lines.Add($EndMark)
    }

    $encoding = New-Object System.Text.UTF8Encoding($false)
    [System.IO.File]::WriteAllLines($HostsPath, $lines, $encoding)

    & ipconfig.exe /flushdns | Out-Null
}

if ($Mode -ne 'status' -and -not (Test-IsAdministrator)) {
    $arguments = @(
        '-NoProfile',
        '-NonInteractive',
        '-ExecutionPolicy',
        'Bypass',
        '-File',
        "`"$PSCommandPath`"",
        '-Mode',
        $Mode
    )

    if (-not [string]::IsNullOrWhiteSpace($RequestPath)) {
        $arguments += @('-RequestPath', "`"$RequestPath`"")
    }

    try {
        $process = Start-Process `
            -FilePath 'powershell.exe' `
            -ArgumentList $arguments `
            -Verb RunAs `
            -WindowStyle Hidden `
            -Wait `
            -PassThru

        exit $process.ExitCode
    } catch {
        Stop-WithError `
            'No se autorizó el cambio. Acepta el aviso de control de cuentas de usuario.' `
            $CancelledExitCode
    }
}

if (-not (Test-Path -LiteralPath $HostsPath -PathType Leaf)) {
    Stop-WithError "No existe el archivo de hosts: $HostsPath"
}

switch ($Mode) {
    'apply' {
        $domains = @(Read-RequestDomains)

        if ($domains.Count -eq 0) {
            Write-HostsBlock -Domains @()
            Write-Output 'KITE_BLOCK_CLEARED'
            exit 0
        }

        Write-HostsBlock -Domains $domains
        Write-Output "KITE_BLOCK_OK count=$($domains.Count)"
        exit 0
    }
    'clear' {
        Write-HostsBlock -Domains @()
        Write-Output 'KITE_BLOCK_CLEARED'
        exit 0
    }
    'status' {
        $domains = @(Read-ManagedDomains)

        foreach ($domain in $domains) {
            Write-Output $domain
        }

        exit 0
    }
}

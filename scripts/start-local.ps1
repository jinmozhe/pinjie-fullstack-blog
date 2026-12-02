[CmdletBinding()]
param(
    [Parameter(Position = 0)]
    [ValidateSet("backend", "admin", "web")]
    [string]$Target = "backend",

    [switch]$Migrate,
    [switch]$CheckPermissions,
    [switch]$ApplyPermissions,
    [switch]$SkipRedis
)

$ErrorActionPreference = "Stop"
Set-StrictMode -Version Latest

# 本地三端统一启动入口，转调 Node 脚本避免编码差异，详见 scripts/start-local.mjs。
$entryScript = Join-Path $PSScriptRoot "start-local.mjs"
$nodeArguments = [System.Collections.Generic.List[string]]::new()
$nodeArguments.Add($entryScript)
$nodeArguments.Add($Target)

if ($Migrate) { $nodeArguments.Add("--migrate") }
if ($CheckPermissions) { $nodeArguments.Add("--check-permissions") }
if ($ApplyPermissions) { $nodeArguments.Add("--apply-permissions") }
if ($SkipRedis) { $nodeArguments.Add("--skip-redis") }

& node @nodeArguments
exit $LASTEXITCODE

# Record Windows 11 evidence (session win32) without Python. The operator answers every scenario of the suite
# listed in ..\..\requirements.json; the log is written as observed and must then pass validate.py.
#   powershell -File record_evidence.ps1 -Item FM-D-04 -Suite trigger -AppName OpenFastMD `
#     -AppId io.github.weiyangzen.openfastmd.desktop -AppVersion 0.1.0 -Edition open -Out log.json
param([Parameter(Mandatory)]$Item, [Parameter(Mandatory)]$Suite, [Parameter(Mandatory)]$AppName,
      [Parameter(Mandatory)]$AppId, [Parameter(Mandatory)]$AppVersion, [Parameter(Mandatory)]$Edition,
      [Parameter(Mandatory)]$Out, $Cell, $Commit, $Recorder = 'operator')
$ErrorActionPreference = 'Stop'
$req = Get-Content -Raw -Encoding UTF8 (Join-Path $PSScriptRoot '..\..\requirements.json') | ConvertFrom-Json
$suiteDef = if ($Suite -eq 'launch') { [pscustomobject]@{ "j14-launch-golden:$Cell" = 'pass' } } else { $req.suites.$Suite }
if (-not $suiteDef -or ($Suite -eq 'launch' -and -not $Cell)) { throw "unknown suite $Suite (launch needs -Cell)" }
$os = Get-CimInstance Win32_OperatingSystem
$scenarios = @()
foreach ($p in $suiteDef.PSObject.Properties) {
  Write-Host "`nScenario $($p.Name) (a correct product gives: $($p.Value))"
  $res = Read-Host '  observed result [pass/released/fail]'
  $obs = Read-Host '  what did you observe (one line)'
  $scenarios += [ordered]@{ name = $p.Name; result = $res.Trim(); observation = $obs.Trim() }
}
$rec = [ordered]@{
  schema = 'fastmd-evidence/v1'; item = $Item; host_os = 'windows'
  host_version = "$($os.Caption) $($os.Version)"; host_arch = $env:PROCESSOR_ARCHITECTURE; session = 'win32'
  app_name = $AppName; app_id = $AppId; app_version = $AppVersion; edition = $Edition
  recorded_at = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ'); recorder = $Recorder
  driver = 'record_evidence.ps1'; scenarios = $scenarios
}
if ($Commit) { $rec.commit = $Commit }
if ($Cell) { $rec.cell = $Cell }
$rec | ConvertTo-Json -Depth 5 | Set-Content -Encoding UTF8 $Out
Write-Host "wrote $Out - validate it with: python3 Tests/acceptance/evidence/validate.py $Out"

# Installs RawBoy Viewer as a user would, checks what Windows knows about it, opens a photo with it, installs over it, removes it,
# and checks that nothing is left:
#
#   windows/tools/check-installer.ps1 "RawBoy Viewer_0.8.0_x64-setup.exe"
#
# It changes the computer it runs on (only the current user's part): for CI, or a virtual machine.
param([Parameter(Mandatory)][string]$Setup)
$ErrorActionPreference = 'Stop'

$folder = "$env:LOCALAPPDATA\RawBoy Viewer"
$exe = "$folder\rawboy-viewer.exe"
$classes = 'HKCU:\Software\Classes'
$progId = 'RawBoyViewer.Photo'

function Check([string]$What, [bool]$IsOk) {
  if (-not $IsOk) { throw "FAIL $What" }
  Write-Output "ok   $What"
}
function Wait-Until([string]$What, [scriptblock]$Test) {
  $end = (Get-Date).AddSeconds(60)
  while (-not (& $Test)) {
    if ((Get-Date) -gt $end) { throw "FAIL $What (waited a minute)" }
    Start-Sleep -Milliseconds 200
  }
  Write-Output "ok   $What"
}
function Get-Registry([string]$Key, [string]$Name = '') {
  if (Test-Path -LiteralPath $Key) { (Get-Item -LiteralPath $Key).GetValue($Name) }
}
function Install([string[]]$Options) {
  $process = Start-Process $Setup $Options -Wait -PassThru
  Check "the installer ends well ($Options)" ($process.ExitCode -eq 0)
}
function Test-Offered([string]$Type) { $null -ne (Get-Registry "$classes\.$Type\OpenWithProgids" $progId) }

$jpgBefore = Get-Registry "$classes\.jpg"
Install '/S'
Check 'the app is there' (Test-Path $exe)
# A new Windows doesn't have Visual C++'s libraries. The names of the DLLs a program needs are plain text in it.
$text = [Text.Encoding]::ASCII.GetString([IO.File]::ReadAllBytes($exe))
Check 'it needs no Visual C++ libraries' ($text -notmatch '(?i)\b(vcruntime|msvcp)140\w*\.dll')
Check 'raws and pictures can be opened with it' ((Test-Offered 'cr3') -and (Test-Offered 'jpg'))
Check 'with the photo in the command' ((Get-Registry "$classes\$progId\shell\open\command") -eq "`"$exe`" `"%1`"")
$capabilities = Get-Registry 'HKCU:\Software\RegisteredApplications' 'RawBoy Viewer'
Check 'it is listed in Default apps' ((Get-Registry "HKCU:\$capabilities" 'ApplicationName') -eq 'RawBoy Viewer')
Check 'it is not the default' ((Get-Registry "$classes\.jpg") -eq $jpgBefore)

$photo = Join-Path ([IO.Path]::GetTempPath()) "Photo $(New-Guid).png"
Copy-Item "$PSScriptRoot\..\..\App\Assets.xcassets\AppIcon.appiconset\icon_256x256.png" $photo
$app = Start-Process $exe "`"$photo`"" -PassThru
$null = $app.Handle # keeps the exit code readable
Wait-Until 'it opens' { $app.Refresh(); $app.MainWindowHandle -ne 0 }
Start-Sleep 10 # the page has to be there to be asked about closing
$null = $app.CloseMainWindow()
Wait-Until 'it closes' { $app.HasExited }
Check 'without an error' ($app.ExitCode -eq 0)
Remove-Item $photo

Install '/S', '/UPDATE'
Check 'it is there after an update' ((Test-Path $exe) -and (Test-Offered 'dng'))

Start-Process "$folder\uninstall.exe" '/S' -Wait
Wait-Until 'the uninstaller removes the app' { -not (Test-Path $folder) }
Wait-Until 'and what Windows knew about it' {
  -not (Test-Path "$classes\$progId") -and -not (Test-Offered 'cr3') -and
  $null -eq (Get-Registry 'HKCU:\Software\RegisteredApplications' 'RawBoy Viewer')
}

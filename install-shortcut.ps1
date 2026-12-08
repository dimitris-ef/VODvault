# Creates (or refreshes) the "VOD Vault" icon on your Desktop.
$root = $PSScriptRoot
$exe = Join-Path $root 'node_modules\electron\dist\electron.exe'
if (-not (Test-Path $exe)) {
  Write-Host 'Electron is missing. Run "npm install" in this folder first.'
  exit 1
}
$desktop = [Environment]::GetFolderPath('Desktop')
$lnk = Join-Path $desktop 'VOD Vault.lnk'
$shell = New-Object -ComObject WScript.Shell
$s = $shell.CreateShortcut($lnk)
$s.TargetPath = $exe
$s.Arguments = '"' + $root + '"'
$s.WorkingDirectory = $root
$s.IconLocation = (Join-Path $root 'assets\icon.ico') + ',0'
$s.Description = 'VOD Vault - Twitch VOD downloader'
$s.Save()
Write-Host "Shortcut created: $lnk"

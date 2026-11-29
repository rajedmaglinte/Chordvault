<#
  Imports songs into ChordVault from a zip (or folder) of ChordPro files, such as ChordVault-Songs.zip.
  Signs in as an admin, sends the songs, and prints what the server says.

  Run (in the folder that holds the zip):
    powershell -ExecutionPolicy Bypass -File .\Import-Songs.ps1 -Zip .\ChordVault-Songs.zip
  Options:
    -Site https://songs.magrem.net   the ChordVault address (default)
    -User rajed                      admin username (asked if left out)
    -Private                         import as private songs instead of public

  Works in Windows PowerShell 5.1 and PowerShell 7.
#>
param(
  [Parameter(Mandatory = $true)][string]$Zip,
  [string]$Site = 'https://songs.magrem.net',
  [string]$User,
  [string]$Password,
  [switch]$Private
)
$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$Site = $Site.TrimEnd('/')

function Send-Json($Method, $Path, $Body, $Token) {
  # Sent as UTF-8 bytes: Windows PowerShell would otherwise garble accented and Tagalog letters.
  $headers = @{}
  if ($Token) { $headers['Authorization'] = "Bearer $Token" }
  $bytes = [Text.Encoding]::UTF8.GetBytes(($Body | ConvertTo-Json -Depth 5 -Compress))
  try {
    return Invoke-RestMethod -Method $Method -Uri "$Site$Path" -Headers $headers -Body $bytes -ContentType 'application/json; charset=utf-8'
  } catch {
    $msg = $_.ErrorDetails.Message
    if ($msg) { try { $msg = ($msg | ConvertFrom-Json).error } catch { } }
    if (-not $msg) { $msg = $_.Exception.Message }
    throw "Server said: $msg"
  }
}

# 1. Read the songs.
if (-not (Test-Path $Zip)) { throw "Not found: $Zip" }
$work = $null
$folder = (Resolve-Path $Zip).Path
if ((Get-Item $folder).PSIsContainer -eq $false) {
  $work = Join-Path ([IO.Path]::GetTempPath()) ("chordvault-import-" + [guid]::NewGuid())
  Expand-Archive -Path $folder -DestinationPath $work
  $folder = $work
}
$files = Get-ChildItem -Path $folder -Recurse -File |
  Where-Object { $_.Extension -match '^\.(cho|chopro|pro|chordpro|crd|txt)$' -and -not $_.Name.StartsWith('._') } |
  Sort-Object FullName
if (-not $files) { throw 'No ChordPro (.cho) files found.' }
$visibility = 'public'
if ($Private) { $visibility = 'private' }
$songs = @()
foreach ($f in $files) {
  $text = [IO.File]::ReadAllText($f.FullName, [Text.Encoding]::UTF8)
  if ($text -notmatch '\{title:') { $text = "{title: $($f.BaseName)}`n$text" }
  $songs += @{ content = $text; visibility = $visibility }
}
Write-Host "Found $($songs.Count) songs."

# 2. Sign in.
if (-not $User) { $User = Read-Host 'Admin username' }
if (-not $Password) {
  $secure = Read-Host "Password for $User" -AsSecureString
  $Password = [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure))
}
$session = Send-Json 'POST' '/api/auth/login' @{ username = $User; password = $Password }
$Password = $null
Write-Host "Signed in as $($session.username) ($($session.role)) at $Site"

# 3. Send them, up to 400 at a time.
$imported = 0; $skipped = 0; $versions = 0; $errors = @()
for ($i = 0; $i -lt $songs.Count; $i += 400) {
  $last = [Math]::Min($i + 399, $songs.Count - 1)
  $batch = @($songs[$i..$last])
  $res = Send-Json 'POST' '/api/songs/import' @{ songs = $batch } $session.token
  $imported += [int]$res.imported
  # 'skipped' is a list of songs already in the library (a number on older servers).
  if ($res.skipped -is [array]) { $skipped += $res.skipped.Count } elseif ($res.skipped) { $skipped += [int]$res.skipped }
  if ($res.versions) { $versions += [int]$res.versions }
  foreach ($e in @($res.errors)) { if ($e) { $errors += "$($files[$i + [int]$e.index].Name): $($e.error)" } }
}
if ($work) { Remove-Item -Recurse -Force $work }

Write-Host ''
Write-Host "Imported: $imported song(s)" -ForegroundColor Green
if ($versions) { Write-Host "  $versions of them added as versions of songs with the same title" }
Write-Host "Already in your library (skipped): $skipped"
if ($errors.Count) {
  Write-Host "Not imported: $($errors.Count)" -ForegroundColor Yellow
  $errors | ForEach-Object { Write-Host "  $_" }
}

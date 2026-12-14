# Installs the Bhramastra companion on Windows. No administrator rights, Node or package manager needed.
#   $env:BHRAMASTRA_EXTENSION_ID='<extension-id>'; irm <release>/install.ps1 | iex
#   $env:BHRAMASTRA_UNINSTALL='1'; irm <release>/install.ps1 | iex
& {
  $ErrorActionPreference = 'Stop'
  $ProgressPreference = 'SilentlyContinue'
  $release = if ($env:BHRAMASTRA_RELEASE_URL) { $env:BHRAMASTRA_RELEASE_URL } else { '__RELEASE_URL__' }
  $name = 'bhramastra-companion-win-x64.tar.gz'
  $work = Join-Path ([IO.Path]::GetTempPath()) ([Guid]::NewGuid().ToString())
  $package = Join-Path $work 'package'
  New-Item -ItemType Directory -Path $package | Out-Null
  try {
    Write-Host 'Downloading the Bhramastra companion...'
    Invoke-WebRequest -UseBasicParsing -Uri "$release/$name" -OutFile (Join-Path $work $name)
    Invoke-WebRequest -UseBasicParsing -Uri "$release/SHA256SUMS" -OutFile (Join-Path $work 'SHA256SUMS')

    $line = Get-Content (Join-Path $work 'SHA256SUMS') | Where-Object { $_.EndsWith("  $name") }
    # .NET rather than Get-FileHash, which Windows PowerShell cannot load when started from PowerShell 7.
    $stream = [IO.File]::OpenRead((Join-Path $work $name))
    try { $hash = [Security.Cryptography.SHA256]::Create().ComputeHash($stream) }
    finally { $stream.Dispose() }
    $actual = [BitConverter]::ToString($hash).Replace('-', '').ToLower()
    if (-not $line -or $line.Split(' ')[0] -ne $actual) { throw 'The download is damaged (checksum mismatch). Run the command again.' }

    # tar is part of Windows 10 (1803) and later.
    tar.exe -xzf (Join-Path $work $name) -C $package
    if ($LASTEXITCODE) { throw 'Could not unpack the download.' }

    $node = Join-Path $package 'node.exe'
    $installer = Join-Path $package 'server\install.mjs'
    if ($env:BHRAMASTRA_UNINSTALL) { & $node $installer uninstall }
    else { & $node $installer install $env:BHRAMASTRA_EXTENSION_ID --payload $package }
    if ($LASTEXITCODE) { throw 'The installer reported an error (see above).' }
  }
  finally {
    Remove-Item -Recurse -Force $work -ErrorAction SilentlyContinue
  }
}

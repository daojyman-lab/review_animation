param([Parameter(Mandatory=$true)][string]$NodeVersion)
$ErrorActionPreference = 'Stop'
$cache = Join-Path $PWD 'tools\desktop'
$output = Join-Path $PWD 'dist\FrameReview'
$sdkVersion = '1.0.3595.46'
$package = Join-Path $cache "webview2.$sdkVersion.zip"
$nodeLicense = Join-Path $cache "node-$NodeVersion.txt"
Add-Type -AssemblyName System.IO.Compression.FileSystem
Add-Type -AssemblyName System.IO.Compression
if (!(Test-Path -LiteralPath $package)) {
    Invoke-WebRequest -UseBasicParsing -Uri "https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/$sdkVersion/microsoft.web.webview2.$sdkVersion.nupkg" -OutFile $package
}
$sha = [System.Security.Cryptography.SHA256]::Create()
try { $hash = [BitConverter]::ToString($sha.ComputeHash([IO.File]::ReadAllBytes($package))).Replace('-', '') }
finally { $sha.Dispose() }
if ($hash -ne 'F448C20859199ECD846A7D693710D143A8CD019AD1DCDC4CD6332D842D871054') {
    throw 'Invalid WebView2 SDK download.'
}
if (!(Test-Path -LiteralPath $nodeLicense)) {
    Invoke-WebRequest -UseBasicParsing -Uri "https://raw.githubusercontent.com/nodejs/node/$NodeVersion/LICENSE" -OutFile $nodeLicense
}
Copy-Item -LiteralPath $nodeLicense -Destination "$output\runtime\Node-LICENSE.txt"
$core = 'Microsoft.Web.WebView2.Core.dll'
$forms = 'Microsoft.Web.WebView2.WinForms.dll'
$sdk = [IO.Compression.ZipFile]::OpenRead($package)
try {
    foreach ($name in "lib/net462/$core", "lib/net462/$forms", 'runtimes/win-x64/native/WebView2Loader.dll', 'LICENSE.txt', 'NOTICE.txt') {
        $entry = $sdk.GetEntry($name)
        $target = if ($name.EndsWith('.txt')) { "runtime\WebView2-$name" } else { $entry.Name }
        [IO.Compression.ZipFileExtensions]::ExtractToFile($entry, (Join-Path $output $target), $true)
    }
} finally { $sdk.Dispose() }
$compiler = "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
& $compiler /nologo /target:winexe /platform:x64 /optimize+ /codepage:65001 "/win32icon:$cache\app.ico" /win32manifest:desktop\app.manifest "/out:$output\FrameReview.exe" "/reference:$output\$core" "/reference:$output\$forms" desktop\FrameReview.cs desktop\LocalServer.cs
if ($LASTEXITCODE -ne 0) { throw 'Desktop build failed.' }

# Only ship the generated application and runtime. Exclude checkout settings, shortcuts and user data.
$zipPath = Join-Path $PWD 'dist\FrameReview-Windows-x64.zip'
$stream = [System.IO.File]::Create($zipPath)
try {
    $archive = [System.IO.Compression.ZipArchive]::new($stream, 'Create')
    $files = Get-Item -LiteralPath "$output\FrameReview.exe", "$output\$core", "$output\$forms", "$output\WebView2Loader.dll"
    $files += Get-ChildItem -LiteralPath "$output\runtime" -Recurse -File -Force
    foreach ($file in $files) {
        $name = $file.FullName.Substring($output.Length + 1).Replace('\', '/')
        if ($name -match '(^|/)(data|\.env[^/]*)(/|$)|\.(db|sqlite|vid)$') { throw "Unexpected data file: $name" }
        [void][System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive, $file.FullName, "FrameReview/$name")
    }
} finally {
    if ($archive) { $archive.Dispose() }
    $stream.Dispose()
}
New-Item -ItemType File -Path "$output\use-project-data" -Force | Out-Null
Write-Output "Ready: $output\FrameReview.exe"
Write-Output "Ready: $zipPath"

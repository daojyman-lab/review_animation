# Run in Windows PowerShell x64 after npm run desktop:build. Uses fixture files only.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
$root = Split-Path -Parent $PSScriptRoot
$app = Join-Path $root 'dist\FrameReview'
$exe = Join-Path $app 'FrameReview.exe'
$oldPath = $env:PATH
$env:PATH = "$app;$oldPath"
$assembly = [Reflection.Assembly]::LoadFrom($exe)
# Construction alone must default to the project shell. Don't show it here:
# that would start the user's server and attach their WebView2 profile.
$shellType = $assembly.GetType('FrameReview', $true)
$flags = [Reflection.BindingFlags]'NonPublic,Instance'
$shell = $shellType.GetConstructor($flags, $null, [type[]]@([Uri]), $null).Invoke([object[]]@($null))
try {
    if ($null -ne $shellType.GetField('player', $flags).GetValue($shell)) {
        throw 'Default startup bypassed the project dashboard.'
    }
    if ($null -eq $shellType.GetField('server', $flags).GetValue($shell)) {
        throw 'Local workspace disconnected.'
    }
    Write-Output 'OK project startup'
} finally { $shell.Dispose() }
$type = $assembly.GetType('ClipPane', $true)
$form = [Windows.Forms.Form]::new()
$form.ShowInTaskbar = $false
$form.StartPosition = 'Manual'
$form.SetBounds(-4000, -4000, 820, 1400)
$main = [Activator]::CreateInstance($type, [object[]]@($false))
$reference = [Activator]::CreateInstance($type, [object[]]@($true))
$form.Controls.Add($main)
$form.Controls.Add($reference)
$main.SetBounds(0, 0, 800, 600)
$reference.SetBounds(0, 600, 800, 600)

function Wait-Playback([scriptblock]$condition, [string]$label) {
    $timer = [Diagnostics.Stopwatch]::StartNew()
    do {
        [Windows.Forms.Application]::DoEvents()
        $main.Tick()
        $reference.Tick()
        if (& $condition) { Write-Output "OK $label"; return }
        Start-Sleep -Milliseconds 15
    } while ($timer.Elapsed.TotalSeconds -lt 10)
    throw "Playback test failed at $label"
}

try {
    $form.Show()
    $main.LoadFile((Join-Path $root 'scripts\fixtures\dash-v1.mp4'), 'A', $true, $null, 0, 0, 0)
    $reference.LoadFile((Join-Path $root 'scripts\fixtures\idle-v1.mp4'), 'B', $true, $null, 0, 0, 0)
    Wait-Playback { $main.Frame -gt 3 -and $reference.Frame -gt 3 } 'simultaneous playback'
    $reference.Pause($true)
    $main.Go(39, $true)
    # mpv reports a seek's target before the destination frame is presented.
    # Wait for the decoder to finish before issuing the next step.
    $engine = $type.GetField('mpv', $flags).GetValue($main)
    Wait-Playback { $main.Frame -eq 39 -and $engine.Text('seeking') -eq 'no' } 'seek'
    $main.Step(1)
    Wait-Playback { $main.Frame -eq 40 -and $engine.Text('seeking') -eq 'no' } 'next frame'
    $main.Step(-1)
    Wait-Playback { $main.Frame -eq 39 } 'previous frame'
} finally {
    $closing = @($main.Shutdown(), $reference.Shutdown())
    Wait-Playback { $closing[0].IsCompleted -and $closing[1].IsCompleted } 'decoder shutdown'
    foreach ($task in $closing) { $task.GetAwaiter().GetResult() }
    $form.Dispose()
    $env:PATH = $oldPath
}

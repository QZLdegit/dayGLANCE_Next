$ErrorActionPreference = 'Stop'
$target = Join-Path $PSScriptRoot 'dist'
$core = Join-Path $PSScriptRoot '..\..\poc'
$compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (!(Test-Path -LiteralPath $compiler)) { throw "Missing C# compiler: $compiler" }
[IO.Directory]::CreateDirectory($target) | Out-Null
$output = Join-Path $target 'dayGLANCE-lab-setup.exe'
& $compiler /nologo /target:exe /optimize+ "/out:$output" "/win32manifest:$PSScriptRoot\setup.manifest" "/resource:$PSScriptRoot\cli.mjs,cli.mjs" "/resource:$PSScriptRoot\dayglance.cmd,dayglance.cmd" "/resource:$core\client.mjs,client.mjs" "/resource:$core\model.mjs,model.mjs" "$PSScriptRoot\setup.cs"
if ($LASTEXITCODE) { throw "Compiler exit code $LASTEXITCODE" }
Write-Output $output

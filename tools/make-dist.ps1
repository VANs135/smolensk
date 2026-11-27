<#
  出免安装文件夹：dist\smolensk-godot\

  目标机要求：Windows x64，什么都不用装（Node / Godot / D:\OCS 引擎仓库都不需要）。
  做法：Godot 编辑器二进制 + 项目文件夹 + 项目内 bin\node.exe + engine\ 便携引擎。

  用法（在任意目录）：
    powershell -NoProfile -ExecutionPolicy Bypass -File E:\godot\Smolensk\tools\make-dist.ps1
  可选：
    -GodotDir  'E:\godot'                 Godot 二进制所在目录
    -OutDir    'E:\godot\Smolensk\dist'   输出根目录
    -SkipBundle                           不重打便携引擎（用现有 engine\training-runner.mjs）
#>
param(
  [string]$GodotDir = 'E:\godot',
  [string]$OutDir = 'E:\godot\Smolensk\dist',
  [switch]$SkipBundle
)

$ErrorActionPreference = 'Stop'
$Project = Split-Path -Parent $PSScriptRoot
$Out = Join-Path $OutDir 'smolensk-godot'

$GodotExe = Join-Path $GodotDir 'Godot_v4.7.2-stable_win64.exe'
$GodotConsole = Join-Path $GodotDir 'Godot_v4.7.2-stable_win64_console.exe'
foreach ($p in @($GodotExe, $GodotConsole)) {
  if (-not (Test-Path -LiteralPath $p)) { throw "缺少 Godot 二进制：$p" }
}
if (-not (Test-Path -LiteralPath (Join-Path $Project 'bin\node.exe'))) { throw "缺少项目内 Node：bin\node.exe" }

if (-not $SkipBundle) {
  Write-Host '[1/4] 重打便携引擎 bundle…'
  Push-Location 'D:\OCS\smolensk'
  try {
    & 'D:\war game\node-v22.12.0-win-x64\node.exe' (Join-Path $Project 'tools\build-engine-portable.mjs')
    if ($LASTEXITCODE -ne 0) { throw '便携 bundle 构建失败' }
  } finally { Pop-Location }
}

Write-Host '[2/4] 准备输出目录…'
if (Test-Path -LiteralPath $Out) { Remove-Item -LiteralPath $Out -Recurse -Force }
New-Item -ItemType Directory -Force -Path $Out | Out-Null
New-Item -ItemType Directory -Force -Path (Join-Path $Out 'project') | Out-Null

Write-Host '[3/4] 复制 Godot 与项目…'
Copy-Item -LiteralPath $GodotExe -Destination $Out
Copy-Item -LiteralPath $GodotConsole -Destination $Out
# 项目本体：排除版本库、编辑器缓存、截图、dist 自身
$Exclude = @('.git', '.godot', '_captures', 'dist', 'node_modules')
Get-ChildItem -LiteralPath $Project -Force | Where-Object { $Exclude -notcontains $_.Name } |
  ForEach-Object {
    Copy-Item -LiteralPath $_.FullName -Destination (Join-Path $Out 'project') -Recurse -Force
  }

# .godot 里必须带的三样：导入后的贴图（不然 png 加载不出来）、全局类缓存（不然 class_name 解析不到）、uid 缓存
# editor/ 与 shader_cache/ 是机器相关的编辑器缓存，目标机首次打开编辑器时会自己重建，不带走
Write-Host '        · 打包 .godot\imported + 类缓存'
$GodotDirOut = Join-Path $Out 'project\.godot'
New-Item -ItemType Directory -Force -Path $GodotDirOut | Out-Null
foreach ($piece in @('imported', 'global_script_class_cache.cfg', 'uid_cache.bin', 'scene_groups_cache.cfg')) {
  $src = Join-Path $Project ".godot\$piece"
  if (Test-Path -LiteralPath $src) {
    Copy-Item -LiteralPath $src -Destination $GodotDirOut -Recurse -Force
  } else {
    Write-Host "        · 跳过缺失项 .godot\$piece"
  }
}

Write-Host '[4/4] 放启动脚本…'
$bat = @'
@echo off
setlocal
cd /d "%~dp0"
start "" "Godot_v4.7.2-stable_win64.exe" --path "project"
endlocal
'@
Set-Content -LiteralPath (Join-Path $Out '启动.bat') -Value $bat -Encoding utf8
$batLog = @'
@echo off
setlocal
cd /d "%~dp0"
"Godot_v4.7.2-stable_win64_console.exe" --path "project"
endlocal
'@
Set-Content -LiteralPath (Join-Path $Out '启动-日志.bat') -Value $batLog -Encoding utf8

$sizeMb = (Get-ChildItem -LiteralPath $Out -Recurse -File | Measure-Object -Property Length -Sum).Sum / 1MB
Write-Host ("完成：{0}（{1:N1} MB）" -f $Out, $sizeMb)
Write-Host '双击 启动.bat 即可；排障用 启动-日志.bat。'
#>

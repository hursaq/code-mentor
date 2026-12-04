param(
    [switch]$DetectOnly,
    [switch]$CliOnly
)

$ErrorActionPreference = 'Stop'

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$RepoRoot = Split-Path -Parent $ScriptDir

$VsCodeVsixItem = Get-ChildItem (Join-Path $RepoRoot 'packages\vscode-ext') -Filter 'code-mentor-vscode-*.vsix' -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 1
$VsCodeVsix = if ($VsCodeVsixItem) { $VsCodeVsixItem.FullName } else { Join-Path $RepoRoot 'packages\vscode-ext\code-mentor-vscode-0.2.0.vsix' }
$VsStudioVsix = Join-Path $RepoRoot 'packages\vs-ext\bin\Release\net472\CodeMentor.VS.vsix'
$CliEntry = Join-Path $RepoRoot 'packages\cli\dist\index.js'

function Find-ExecutableFromPaths {
    param(
        [string]$CommandName,
        [string[]]$CandidatePaths
    )
    $cmd = Get-Command $CommandName -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($cmd -and $cmd.Source -and (Test-Path $cmd.Source)) {
        return $cmd.Source
    }
    foreach ($p in $CandidatePaths) {
        if ($p -and (Test-Path $p)) {
            return $p
        }
    }
    return $null
}

function Detect-InstalledEditors {
    $targets = New-Object System.Collections.Generic.List[object]

    # 1. Visual Studio Code
    $vscodePath = Find-ExecutableFromPaths -CommandName 'code' -CandidatePaths @(
        "$env:LOCALAPPDATA\Programs\Microsoft VS Code\bin\code.cmd",
        "$env:ProgramFiles\Microsoft VS Code\bin\code.cmd",
        "${env:ProgramFiles(x86)}\Microsoft VS Code\bin\code.cmd",
        "D:\Microsoft VS Code\bin\code.cmd"
    )
    if ($vscodePath) {
        $targets.Add([PSCustomObject]@{
            Id          = 'vscode'
            Name        = 'Visual Studio Code'
            Category    = 'VSCodeExtension'
            Detail      = $vscodePath
            Executable  = $vscodePath
            Artifact    = $VsCodeVsix
            Ready       = (Test-Path $VsCodeVsix)
            DefaultPick = $true
        })
    }

    # 2. Cursor（兼容 VS Code VSIX）
    $cursorPath = Find-ExecutableFromPaths -CommandName 'cursor' -CandidatePaths @(
        "$env:LOCALAPPDATA\Programs\cursor\resources\app\bin\cursor.cmd",
        "$env:LOCALAPPDATA\Programs\Cursor\resources\app\bin\cursor.cmd"
    )
    if ($cursorPath) {
        $targets.Add([PSCustomObject]@{
            Id          = 'cursor'
            Name        = 'Cursor（兼容 VS Code 插件）'
            Category    = 'VSCodeExtension'
            Detail      = $cursorPath
            Executable  = $cursorPath
            Artifact    = $VsCodeVsix
            Ready       = (Test-Path $VsCodeVsix)
            DefaultPick = $true
        })
    }

    # 3. Windsurf（兼容 VS Code VSIX）
    $windsurfPath = Find-ExecutableFromPaths -CommandName 'windsurf' -CandidatePaths @(
        "$env:LOCALAPPDATA\Programs\Windsurf\bin\windsurf.cmd"
    )
    if ($windsurfPath) {
        $targets.Add([PSCustomObject]@{
            Id          = 'windsurf'
            Name        = 'Windsurf（兼容 VS Code 插件）'
            Category    = 'VSCodeExtension'
            Detail      = $windsurfPath
            Executable  = $windsurfPath
            Artifact    = $VsCodeVsix
            Ready       = (Test-Path $VsCodeVsix)
            DefaultPick = $false
        })
    }

    # 4. Visual Studio 2022 / 2026（通过官方 vswhere.exe 探测全部已安装实例）
    $vswhere = "${env:ProgramFiles(x86)}\Microsoft Visual Studio\Installer\vswhere.exe"
    if (Test-Path $vswhere) {
        try {
            $jsonRaw = & $vswhere -all -format json 2>$null
            if ($jsonRaw) {
                $instances = $jsonRaw | ConvertFrom-Json
                foreach ($inst in $instances) {
                    $instPath = $inst.installationPath
                    $installerExe = Join-Path $instPath 'Common7\IDE\VSIXInstaller.exe'
                    if (-not (Test-Path $installerExe)) {
                        $installerExe = "${env:ProgramFiles(x86)}\Microsoft Visual Studio\Installer\resources\app\ServiceHub\Services\Microsoft.VisualStudio.Setup.Service\VSIXInstaller.exe"
                    }
                    $display = if ($inst.displayName) { "$($inst.displayName) ($($inst.installationVersion))" } else { "Visual Studio ($instPath)" }
                    $targets.Add([PSCustomObject]@{
                        Id          = "vs-$($inst.instanceId)"
                        Name        = $display
                        Category    = 'VisualStudioVSIX'
                        Detail      = $instPath
                        Executable  = $installerExe
                        Artifact    = $VsStudioVsix
                        Ready       = ((Test-Path $VsStudioVsix) -and (Test-Path $installerExe))
                        DefaultPick = $true
                    })
                }
            }
        } catch {
            # 忽略 vswhere 异常
        }
    }

    # 5. 老旧/轻量代码编辑器检测（Dev-C++ / Code::Blocks / Notepad++ / Sublime Text / Vim）
    $legacyFound = New-Object System.Collections.Generic.List[string]
    $legacyChecks = @(
        @{ Label = 'Dev-C++'; Paths = @('C:\Program Files (x86)\Dev-Cpp\devcpp.exe', 'C:\Program Files\Dev-Cpp\devcpp.exe', 'D:\Dev-Cpp\devcpp.exe', 'C:\Program Files (x86)\Embarcadero\Dev-Cpp\devcpp.exe') },
        @{ Label = 'Code::Blocks'; Paths = @('C:\Program Files\CodeBlocks\codeblocks.exe', 'C:\Program Files (x86)\CodeBlocks\codeblocks.exe', 'D:\CodeBlocks\codeblocks.exe') },
        @{ Label = 'Notepad++'; Paths = @('C:\Program Files\Notepad++\notepad++.exe', 'C:\Program Files (x86)\Notepad++\notepad++.exe', 'D:\Notepad++\notepad++.exe') },
        @{ Label = 'Sublime Text'; Paths = @('C:\Program Files\Sublime Text\sublime_text.exe', 'C:\Program Files\Sublime Text 3\sublime_text.exe') },
        @{ Label = 'Vim / gVim'; Paths = @('C:\Program Files\Vim\vim91\gvim.exe', 'C:\Program Files (x86)\Vim\vim90\gvim.exe') }
    )
    foreach ($chk in $legacyChecks) {
        foreach ($p in $chk.Paths) {
            if (Test-Path $p) {
                $legacyFound.Add($chk.Label)
                break
            }
        }
    }
    if ((Get-Command vim -ErrorAction SilentlyContinue) -and (-not $legacyFound.Contains('Vim / gVim'))) {
        $legacyFound.Add('Vim / gVim')
    }

    $legacyHint = if ($legacyFound.Count -gt 0) {
        "已检测到：$($legacyFound -join '、')（在桌面生成一键监听与看板快捷脚本）"
    } else {
        "适用于 Dev-C++ / Code::Blocks / Notepad++ / 记事本等任意老旧编辑器（在桌面生成快捷脚本）"
    }

    $targets.Add([PSCustomObject]@{
        Id          = 'legacy-companion'
        Name        = '老旧编辑器通用伴侣（文件保存自动检错 + 浏览器图谱看板）'
        Category    = 'LegacyCompanion'
        Detail      = $legacyHint
        Executable  = 'node'
        Artifact    = $CliEntry
        Ready       = (Test-Path $CliEntry)
        DefaultPick = ($legacyFound.Count -gt 0)
    })

    return $targets
}

function Install-LegacyShortcuts {
    param([scriptblock]$Log)

    $desktop = [Environment]::GetFolderPath('Desktop')
    $watchBat = Join-Path $desktop 'CodeMentor 监听老旧编辑器.bat'
    $boardBat = Join-Path $desktop 'CodeMentor 打开知识图谱看板.bat'

    $watchContent = @"
@echo off
chcp 65001 >nul
title CodeMentor 老旧编辑器监听伴侣
echo 正在打开文件夹选择框，请选择你存放 C / Python / Java 代码的目录...
for /f "usebackq delims=" %%I in (`powershell -NoProfile -STA -Command "Add-Type -AssemblyName System.Windows.Forms; $f = New-Object System.Windows.Forms.FolderBrowserDialog; $f.Description = '选择要监听的代码目录（保存文件即自动检错讲解）'; if ($f.ShowDialog() -eq 'OK') { Write-Output $f.SelectedPath }"`) do set "TARGET_DIR=%%I"
if "%TARGET_DIR%"=="" (
    echo 已取消选择。
    pause
    exit /b 0
)
echo 开始监听目录：%TARGET_DIR%
node "$CliEntry" watch "%TARGET_DIR%"
pause
"@

    $boardContent = @"
@echo off
chcp 65001 >nul
title CodeMentor 知识图谱与复习看板
node "$CliEntry" start
pause
"@

    $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
    [System.IO.File]::WriteAllText($watchBat, $watchContent, $utf8NoBom)
    [System.IO.File]::WriteAllText($boardBat, $boardContent, $utf8NoBom)
    & $Log "[成功] 已在桌面生成快捷启动器：$watchBat"
    & $Log "[成功] 已在桌面生成看板启动器：$boardBat"
}

function Install-SingleTarget {
    param(
        [object]$Target,
        [scriptblock]$Log
    )

    if (-not $Target.Ready) {
        & $Log "[跳过] $($Target.Name)：缺少安装包产物 ($($Target.Artifact))，请先执行构建。"
        return $false
    }

    if ($Target.Category -eq 'VSCodeExtension') {
        & $Log "正在向 $($Target.Name) 安装插件..."
        try {
            $out = & $Target.Executable --install-extension $Target.Artifact --force 2>&1
            foreach ($line in $out) {
                if ($line) { & $Log "  $line" }
            }
            if ($LASTEXITCODE -eq 0) {
                & $Log "[成功] $($Target.Name) 插件安装完成！请重启或在窗口内执行 Reload Window。"
                return $true
            }
            & $Log "[失败] $($Target.Name) 安装返回退出码 $LASTEXITCODE。"
            return $false
        } catch {
            & $Log "[失败] $($Target.Name) 安装异常：$($_.Exception.Message)"
            return $false
        }
    }

    if ($Target.Category -eq 'VisualStudioVSIX') {
        & $Log "正在调用 Visual Studio 官方 VSIX 安装程序为 $($Target.Name) 安装..."
        try {
            $proc = Start-Process -FilePath $Target.Executable -ArgumentList "`"$($Target.Artifact)`"" -PassThru -Wait
            if ($proc.ExitCode -eq 0 -or $proc.ExitCode -eq 1001) {
                & $Log "[成功] $($Target.Name) 安装程序已完成（退出码 $($proc.ExitCode)）。重启 Visual Studio 后在「视图 -> 其他窗口 -> CodeMentor 新手导师与知识图谱」打开。"
                return $true
            }
            & $Log "[提示] Visual Studio 安装程序退出码 $($proc.ExitCode)（若你手动取消或已安装旧版请按弹窗提示操作）。"
            return $false
        } catch {
            & $Log "[失败] 无法拉起 VSIXInstaller：$($_.Exception.Message)"
            return $false
        }
    }

    if ($Target.Category -eq 'LegacyCompanion') {
        Install-LegacyShortcuts -Log $Log
        return $true
    }

    return $false
}

$detected = Detect-InstalledEditors

if ($DetectOnly) {
    Write-Output "=== CodeMentor 自动检测本机已安装软件结果（共 $($detected.Count) 项） ==="
    foreach ($item in $detected) {
        $readyText = if ($item.Ready) { '安装包就绪' } else { '缺少产物' }
        Write-Output "- [$($item.Category)] $($item.Name) | $readyText | $($item.Detail)"
    }
    exit 0
}

if ($CliOnly) {
    Write-Host "`n================ CodeMentor 智能安装向导 ================" -ForegroundColor Yellow
    for ($i = 0; $i -lt $detected.Count; $i++) {
        $item = $detected[$i]
        $status = if ($item.Ready) { '就绪' } else { '未构建' }
        Write-Host ("  [{0}] {1} ({2})" -f ($i + 1), $item.Name, $status)
        Write-Host ("      路径/说明：{0}" -f $item.Detail) -ForegroundColor DarkGray
    }
    $raw = Read-Host "`n请输入要安装的编号（多个用英文逗号隔开，例如 1,2；直接回车退出）"
    if (-not $raw.Trim()) { exit 0 }
    $indices = $raw.Split(',') | ForEach-Object { $_.Trim() } | Where-Object { $_ -match '^\d+$' }
    foreach ($idxStr in $indices) {
        $idx = [int]$idxStr - 1
        if ($idx -ge 0 -and $idx -lt $detected.Count) {
            Install-SingleTarget -Target $detected[$idx] -Log { param($m) Write-Host $m }
        }
    }
    exit 0
}

# 默认启动原生 Windows 深色简洁图形安装向导（WinForms）
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
[System.Windows.Forms.Application]::EnableVisualStyles()

$bgDark = [System.Drawing.Color]::FromArgb(18, 20, 24)
$panelDark = [System.Drawing.Color]::FromArgb(26, 29, 36)
$fgLight = [System.Drawing.Color]::FromArgb(236, 239, 244)
$fgMuted = [System.Drawing.Color]::FromArgb(154, 163, 178)
$accentAmber = [System.Drawing.Color]::FromArgb(234, 179, 56)

$form = New-Object System.Windows.Forms.Form
$form.Text = 'CodeMentor 智能安装向导'
$form.Size = New-Object System.Drawing.Size(680, 560)
$form.StartPosition = 'CenterScreen'
$form.BackColor = $bgDark
$form.ForeColor = $fgLight
$form.Font = New-Object System.Drawing.Font('Microsoft YaHei UI', 9.5)
$form.FormBorderStyle = 'FixedDialog'
$form.MaximizeBox = $false

$titleLbl = New-Object System.Windows.Forms.Label
$titleLbl.Text = 'CodeMentor — 自动识别本机编辑器安装向导'
$titleLbl.Font = New-Object System.Drawing.Font('Microsoft YaHei UI', 13, [System.Drawing.FontStyle]::Bold)
$titleLbl.ForeColor = $fgLight
$titleLbl.Location = New-Object System.Drawing.Point(22, 16)
$titleLbl.AutoSize = $true
$form.Controls.Add($titleLbl)

$subLbl = New-Object System.Windows.Forms.Label
$subLbl.Text = "已自动扫描当前电脑，请勾选你希望安装 CodeMentor 的代码编辑器（共享同一份错题记忆与知识图谱）："
$subLbl.ForeColor = $fgMuted
$subLbl.Location = New-Object System.Drawing.Point(22, 48)
$subLbl.Size = New-Object System.Drawing.Size(620, 24)
$form.Controls.Add($subLbl)

$listPanel = New-Object System.Windows.Forms.Panel
$listPanel.Location = New-Object System.Drawing.Point(22, 78)
$listPanel.Size = New-Object System.Drawing.Size(622, 230)
$listPanel.BackColor = $panelDark
$listPanel.BorderStyle = 'FixedSingle'
$listPanel.AutoScroll = $true
$form.Controls.Add($listPanel)

$checkBoxes = New-Object System.Collections.Generic.List[object]
$y = 12
foreach ($item in $detected) {
    $cb = New-Object System.Windows.Forms.CheckBox
    $cb.Text = $item.Name
    $cb.Checked = ($item.DefaultPick -and $item.Ready)
    $cb.Enabled = $item.Ready
    $cb.ForeColor = if ($item.Ready) { $fgLight } else { $fgMuted }
    $cb.Font = New-Object System.Drawing.Font('Microsoft YaHei UI', 9.5, [System.Drawing.FontStyle]::Bold)
    $cb.Location = New-Object System.Drawing.Point(14, $y)
    $cb.Size = New-Object System.Drawing.Size(580, 22)
    $cb.Tag = $item
    $listPanel.Controls.Add($cb)
    $checkBoxes.Add($cb)

    $desc = New-Object System.Windows.Forms.Label
    $desc.Text = if ($item.Ready) { $item.Detail } else { "未找到安装包产物：$($item.Artifact)" }
    $desc.ForeColor = $fgMuted
    $desc.Font = New-Object System.Drawing.Font('Microsoft YaHei UI', 8.5)
    $desc.Location = New-Object System.Drawing.Point(34, ($y + 22))
    $desc.Size = New-Object System.Drawing.Size(560, 20)
    $listPanel.Controls.Add($desc)

    $y += 50
}

$logBox = New-Object System.Windows.Forms.TextBox
$logBox.Location = New-Object System.Drawing.Point(22, 322)
$logBox.Size = New-Object System.Drawing.Size(622, 130)
$logBox.Multiline = $true
$logBox.ReadOnly = $true
$logBox.ScrollBars = 'Vertical'
$logBox.BackColor = [System.Drawing.Color]::FromArgb(14, 15, 17)
$logBox.ForeColor = [System.Drawing.Color]::FromArgb(196, 206, 222)
$logBox.Font = New-Object System.Drawing.Font('Consolas', 9)
$logBox.Text = "扫描完成：共发现 $($detected.Count) 个可安装目标。勾选后点击「立即安装选中项」。`r`n"
$form.Controls.Add($logBox)

$appendLog = {
    param([string]$msg)
    $logBox.AppendText("$msg`r`n")
    $logBox.Refresh()
    [System.Windows.Forms.Application]::DoEvents()
}

$btnInstall = New-Object System.Windows.Forms.Button
$btnInstall.Text = '立即安装选中项'
$btnInstall.Location = New-Object System.Drawing.Point(408, 466)
$btnInstall.Size = New-Object System.Drawing.Size(134, 36)
$btnInstall.BackColor = $accentAmber
$btnInstall.ForeColor = [System.Drawing.Color]::FromArgb(18, 16, 10)
$btnInstall.FlatStyle = 'Flat'
$btnInstall.Font = New-Object System.Drawing.Font('Microsoft YaHei UI', 9.5, [System.Drawing.FontStyle]::Bold)
$form.Controls.Add($btnInstall)

$btnClose = New-Object System.Windows.Forms.Button
$btnClose.Text = '关闭'
$btnClose.Location = New-Object System.Drawing.Point(552, 466)
$btnClose.Size = New-Object System.Drawing.Size(92, 36)
$btnClose.BackColor = $panelDark
$btnClose.ForeColor = $fgLight
$btnClose.FlatStyle = 'Flat'
$form.Controls.Add($btnClose)

$btnClose.Add_Click({ $form.Close() })

$btnInstall.Add_Click({
    $selected = @($checkBoxes | Where-Object { $_.Checked })
    if ($selected.Count -eq 0) {
        [System.Windows.Forms.MessageBox]::Show('请至少勾选一个要安装的编辑器！', '提示', 'OK', 'Information') | Out-Null
        return
    }

    $btnInstall.Enabled = $false
    $btnInstall.Text = '安装中...'
    $okCount = 0
    & $appendLog '----------------------------------------'
    foreach ($cb in $selected) {
        $target = $cb.Tag
        if (Install-SingleTarget -Target $target -Log $appendLog) {
            $okCount++
        }
    }
    & $appendLog "----------------------------------------"
    & $appendLog "安装流程结束：成功 $okCount / $($selected.Count) 项。"
    $btnInstall.Enabled = $true
    $btnInstall.Text = '立即安装选中项'
})

[void]$form.ShowDialog()

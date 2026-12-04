import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * 零重型依赖的 VSIX 标准打包脚本（生成符合 VS Code OPC 规范的 .vsix 安装包）
 */
const root = path.dirname(fileURLToPath(import.meta.url));
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

const stageDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cm-vsix-stage-'));
const extStage = path.join(stageDir, 'extension');
fs.mkdirSync(extStage, { recursive: true });

function copyRecursive(src, dest) {
  const stat = fs.statSync(src);
  if (stat.isDirectory()) {
    fs.mkdirSync(dest, { recursive: true });
    for (const entry of fs.readdirSync(src)) {
      if (entry.endsWith('.map')) continue;
      copyRecursive(path.join(src, entry), path.join(dest, entry));
    }
  } else {
    fs.copyFileSync(src, dest);
  }
}

try {
  // 复制运行所需文件到 extension/
  const filesToCopy = ['package.json', 'README.md'];
  for (const f of filesToCopy) {
    const src = path.join(root, f);
    if (fs.existsSync(src)) fs.copyFileSync(src, path.join(extStage, f));
  }
  copyRecursive(path.join(root, 'dist'), path.join(extStage, 'dist'));
  copyRecursive(path.join(root, 'media'), path.join(extStage, 'media'));

  // 写入 OPC [Content_Types].xml
  const contentTypes = `<?xml version="1.0" encoding="utf-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension=".json" ContentType="application/json"/>
  <Default Extension=".js" ContentType="application/javascript"/>
  <Default Extension=".mjs" ContentType="application/javascript"/>
  <Default Extension=".css" ContentType="text/css"/>
  <Default Extension=".html" ContentType="text/html"/>
  <Default Extension=".svg" ContentType="image/svg+xml"/>
  <Default Extension=".md" ContentType="text/markdown"/>
  <Default Extension=".vsixmanifest" ContentType="text/xml"/>
</Types>`;
  fs.writeFileSync(path.join(stageDir, '[Content_Types].xml'), contentTypes, 'utf8');

  // 写入标准 extension.vsixmanifest
  const categories = (pkg.categories || ['Education']).join(',');
  const manifest = `<?xml version="1.0" encoding="utf-8"?>
<PackageManifest Version="2.0.0" xmlns="http://schemas.microsoft.com/developer/vsx-schema/2011" xmlns:d="http://schemas.microsoft.com/developer/vsx-schema-design/2011">
  <Metadata>
    <Identity Language="en-US" Id="${pkg.name}" Version="${pkg.version}" Publisher="${pkg.publisher}" />
    <DisplayName>${pkg.displayName}</DisplayName>
    <Description xml:space="preserve">${pkg.description}</Description>
    <Categories>${categories}</Categories>
    <Properties>
      <Property Id="Microsoft.VisualStudio.Code.Engine" Value="^1.90.0" />
      <Property Id="Microsoft.VisualStudio.Code.ExtensionDependencies" Value="" />
      <Property Id="Microsoft.VisualStudio.Code.ExtensionPack" Value="" />
      <Property Id="Microsoft.VisualStudio.Code.ExtensionKind" Value="ui,workspace" />
    </Properties>
  </Metadata>
  <Installation>
    <InstallationTarget Id="Microsoft.VisualStudio.Code" />
  </Installation>
  <Dependencies />
  <Assets>
    <Asset Type="Microsoft.VisualStudio.Code.Manifest" Path="extension/package.json" Addressable="true" />
    <Asset Type="Microsoft.VisualStudio.Services.Content.Details" Path="extension/README.md" Addressable="true" />
  </Assets>
</PackageManifest>`;
  fs.writeFileSync(path.join(stageDir, 'extension.vsixmanifest'), manifest, 'utf8');

  const outFile = path.join(root, `${pkg.name}-${pkg.version}.vsix`);
  if (fs.existsSync(outFile)) fs.unlinkSync(outFile);

  // 使用 .NET ZipArchive 显式以标准正斜杠写入每个条目，确保 100% 兼容 VS Code OPC 规范
  const psScript = `
    Add-Type -AssemblyName System.IO.Compression;
    Add-Type -AssemblyName System.IO.Compression.FileSystem;
    $stage = [System.IO.Path]::GetFullPath($env:CM_STAGE);
    $archive = [System.IO.Compression.ZipFile]::Open($env:CM_OUT, [System.IO.Compression.ZipArchiveMode]::Create);
    try {
      Get-ChildItem -Path $stage -Recurse -File | ForEach-Object {
        $rel = $_.FullName.Substring($stage.Length).TrimStart('\\', '/').Replace('\\', '/');
        [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive, $_.FullName, $rel, [System.IO.Compression.CompressionLevel]::Optimal) | Out-Null;
      }
    } finally {
      $archive.Dispose();
    }
  `;
  execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', psScript], {
    env: { ...process.env, CM_STAGE: stageDir, CM_OUT: outFile },
    stdio: 'inherit',
  });

  const sizeKb = (fs.statSync(outFile).size / 1024).toFixed(1);
  console.log(`[vscode-ext] VSIX 打包完成：${outFile} (${sizeKb} KB)`);
} finally {
  fs.rmSync(stageDir, { recursive: true, force: true });
}

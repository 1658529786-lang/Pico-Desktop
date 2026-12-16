# 从源码构建 Pico

以下步骤面向维护桌面程序的开发者。安装和使用请参阅 [Pico 使用指南](Pico-使用指南.md)。

## 构建环境

开发环境使用 Windows x64、Node.js 24、npm、7-Zip、.NET Framework 4.x 编译器及 NSIS。普通安装用户直接使用发布页中的程序。构建须单独准备脚本中按摘要锁定的第三方归档、授权文件及构建工具。

构建缓存可通过 `QAH_BUILD_CACHE` 指定。单独配置 `QAH_VENDOR`、`QAH_ANDROID_SDK`、`QAH_7ZIP` 可指定组件归档、SDK 与 7-Zip 的路径。请使用空白缓存或自己的专用构建缓存。

1. 运行 `npm ci --prefix desktop`。按 `desktop/scripts/runtime.mjs` 中的文件名和摘要准备 Electron、Node、MinGit、go-ios、pnpm、JDK、Maven 与 Python，按 `desktop/runtime/tools.lock.json` 提供额外工具。
2. 准备 [会话组件 0.6.6](https://github.com/jazzenchen/agent-hud-open/tree/v0.6.6) 的许可证和图标源码到构建缓存的 `hud-src`，以及 `rcedit.exe`、`nsis/makensis.exe` 和 `nsis-resources/plugins/x86-unicode/nsis7z.dll`。
3. 按 `desktop/scripts/codex-runtime.mjs`、`powershell.mjs` 及 `desktop/runtime/office.lock.json` 准备对应版本的 Codex 命令行归档、许可和声明、PowerShell 及 Maven Central 中的 JAR。
4. 在仓库根目录执行以下命令。首次准备运行组件需要能访问对应的软件源。

```powershell
node desktop/scripts/check-public.mjs
node desktop/scripts/runtime.mjs
node desktop/scripts/build.mjs
node desktop/scripts/start.mjs
node desktop/scripts/package.mjs --runtime
```

## 发布原理

完整包内有分组索引及独立压缩的数据块。更新器验证签名，再读取指定的 HTTP 字节范围。它在新目录准备并校验文件，通过后才切换版本。服务器忽略分段请求时更新器会停止下载。自建分发渠道应配置自己的仓库、更新公钥和签名密钥。签名私钥不在源码或安装包内。

Pico HUD 与工作台共享渲染进程。构建缓存的 `hud-src` 使用上游 0.6.6 的提供方图标和许可文件，无需下载独立 HUD 安装程序。第三方软件和资源的原始署名及许可证随安装文件保留。

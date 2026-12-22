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

## 构建 Mac 桌面端

Apple 芯片版与 Windows 共用应用代码、运行概览、九个工作台页面、灵动岛和接单服务。打包前从同一修订构建完整 Windows 镜像，使用不含用户数据的目录，保留 `.pico-index` 和运行环境。`IMAGE` 为该镜像根目录，`ASSETS` 为已有的独立构建缓存目录。以下命令以 `desktop` 为工作目录。

```sh
node scripts/check-public.mjs
node scripts/portable-mac.mjs "$IMAGE" "$ASSETS/portable.rt"
python3 scripts/fetch-mac.py "$ASSETS"
python3 scripts/fetch-mac.py "$ASSETS" --offline
name="Pico-1.1.7-macOS-arm64-unsigned.zip"
python3 scripts/package-mac.py --image "$IMAGE" --assets "$ASSETS" --arch arm64 --out "$name"
python3 scripts/verify-mac.py "$name" --arch arm64
```

构建机使用 Node 24 与 Python 3.11 或更新版本，需有 packaging 或带 packaging 的 pip。打包阶段会根据 macOS 目标架构和 Python 3.13.5 检查依赖关系，缺少必需模块时停止生成交付文件。在空缓存中只生成一次 `portable.rt`，脚本核对原始索引中的每个数据块。其他归档和 Python 依赖按 `mac-inputs.json`、`mac-urls.json`、`mac-python.json` 获取和核验。离线复用时跳过生成和下载命令。使用 `python3 scripts/preview-tools.py 路径` 核对 Apple 芯片归档并生成开发预览工具。只将公共模板、应用代码、示例配置与软件运行依赖打入 ZIP。Apple 芯片版采用预编译的 iOS 原生模块。

### 在 Mac 上验证和签名

保留未解压的原包，采用本批次记录的 SHA-256。使用安装了 Xcode 命令行工具的 Mac，签名前确保运行的是正确的架构。发布前务必在真实目标系统上用专用账号执行完整验收。以下为 Apple 芯片本机开发预览示例。

```sh
python3 scripts/release-mac.py "$ZIP" --arch arm64 --sha256 "$SHA256" --local-preview --out ./Pico.app
python3 scripts/smoke-mac.py ./Pico.app --local-preview
python3 scripts/smoke-mac.py ./Pico.app --local-preview --launch
```

预览使用本机开发签名，限内部调试。`--launch` 会打开使用隔离配置的工作台，仅监听回环地址。手动最小化、恢复窗口并正常退出以完成验证。真实登录、钥匙串读写、访达预览、设备和外部回调需另行验收。

团队发布时使用已登记的 Developer ID Application 身份及钥匙串公证配置。只有显式提供 `--notary-profile` 才会向 Apple 提交，可选 `--dmg` 同时生成带应用程序快捷方式的磁盘映像。下列命令仅供经授权的发布人员使用。

```sh
python3 scripts/release-mac.py "$ZIP" --arch arm64 --sha256 "$SHA256" --identity "$IDENTITY" --notary-profile "$PROFILE" --out ./Pico-1.1.7-macOS-arm64.zip --dmg ./Pico-1.1.7-macOS-arm64.dmg
```

正式发布前在干净 Mac 上验证安装的应用，运行 `smoke-mac.py` 时去掉 `--local-preview`。Mac 自动更新使用独立渠道和对应架构的签名清单。在已有发布密钥的 Windows 构建账号下，将公证后的 ZIP 与同名 `.release.json` 放进独立目录，执行 `node scripts/mac-manifest.mjs Pico-1.1.7-macOS-arm64.zip arm64 1.1.7`，复核清单与分块索引。工具不会上传文件。版本号应高于目标客户机当前版本才会触发自动升级。预览包禁止作为自动更新包发布。

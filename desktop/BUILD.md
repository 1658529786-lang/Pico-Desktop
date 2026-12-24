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

## 合并后如何验证五项修复

[PR #6](https://github.com/1658529786-lang/Pico-Desktop/pull/6) 处理主会话接续、后继派单、资源等待、报告收尾和原标签恢复。公开源码和自用增量版使用不同的浏览器适配器。两个渠道共用测试，分别核对 10 个相关模块。下面的命令以 `desktop` 为工作目录。

### 公开工作台

- `npm test` 包含源码检查和常规回归。`scripts/build.mjs` 在复制前后核对模块，`scripts/package.mjs` 也检查已有 Windows 镜像，包括 `--skip-build`。`scripts/package-mac.py` 在创建 ZIP 之前用 Node 24 检查所选 Windows 镜像中的应用文件。
- `scripts/fix-baselines.json` 记录已复核的文件摘要。修改受保护文件时，先检查实际差异，分别在目标渠道上运行下列回归并复核两端镜像，再提交对应渠道的新摘要。不要用候选文件自动改写基准，也不要将一个渠道的文件直接覆盖到另一个渠道。
- Node 脚本按原始文件字节比较，须保留仓库的换行规则。只改没有受保护的文件或新产品版本号不会触发这项检查。

### 自用增量渠道

`pico-internal` 是分发标签。客户端读取该标签下的 `Pico-internal.json`，核实签名后选择 `win32-x64` 或 `darwin-arm64` 对应的增量包。发布标签指向的 Git 提交本身不足以证明制品来源。合并仓库不会改变已经发布的清单或推送安装包。

1. 在可信构建机准备经过授权的自用版构建工程。`PAIR` 为包含签名清单和同版两份 `.pico` 的目录。`port` 仅支持原始的 1.1.13。它检查清单签名、两个包的摘要和两端旧模块的一致性，再在全新目录写出 10 个复核过的主程序文件。命令不会执行下载的代码，不会覆盖旧目录，也不会修改已安装应用。

```sh
node scripts/self-release.mjs port "$PAIR" "$NEW_OUTPUT"
```

2. 构建者复核输出后，在独立的自用版构建目录中合入 `main/` 下的这 10 个模块。保留该渠道的其余源码、升级逻辑和发布身份。后续版本应从已合入改动的源码继续构建。不要对新版或已签名的应用强行重放旧版补丁。
3. 将 `APP` 设为待发布镜像中的 `resources/app` 或 `Contents/Resources/app`。验证两端应用代码，使用可信客户端路径在隔离目录中运行完整回归。普通 `npm test` 会跳过需要显式客户端或 1.1.13 原包的集成测试。以下最后一条命令使用 1.1.13 的原始分发包作为回归输入。

```sh
node scripts/fix-guard.mjs self "$APP"
node scripts/continuation.test.mjs "$APP/main" "$PICO_CODEX" "$DESKTOP_CODEX"
node scripts/native-pickup.test.mjs "$APP/main" "$PICO_CODEX" "$DESKTOP_CODEX"
node scripts/tab-recovery.test.mjs "$APP/main"
node scripts/fix-guard.test.mjs "$PAIR"
```

4. 按原发布流程生成更高版本、可从目标旧版升级的 Windows 和 Mac 增量包。由原发布环境在签名前向清单的 payload 写入 `source`，其 `repository` 为 `1658529786-lang/Pico-Desktop`，`ref` 为 `refs/heads/main`，`commit` 为构建实际使用的完整提交号。仅当构建输入确实对应该提交时才可填写。若还有外部工程，应另行记录其版本及产物来源，不能将公开提交当成整个外部工程的证明。私钥和完整运行环境不随本仓库分发。
5. 在上传前，对签名后的两个新包和清单执行下面的检查，将非零退出状态作为停止发布的条件。`APPROVED_SHA` 从审定的主分支构建记录独立取得。发布完成后用相同参数核对 GitHub 返回的文件。不要复用旧版本号，也不要在签名后编辑清单。

```sh
node scripts/self-release.mjs check "$NEW_PAIR" 1.1.13 "$APPROVED_SHA"
node scripts/self-release.mjs check --github 1.1.13 "$APPROVED_SHA"
```

`check` 返回 0 表示本次检查通过，1 表示版本、升级起点、受保护模块或指定的来源不匹配，2 表示检查未完成。仅查看当前已发布包可用 `npm run check:updates`。省略提交号时不会认定已核实分支来源。签名验证和文件比对不能替代实际升级验收，也不会打开、安装或发布软件。

这套检查不持有签名权限，不负责构建自用版的其余运行环境。外部发布入口必须显式调用检查并处理退出状态，仓库内的脚本无法阻止未接入的外部工具上传制品。

### Windows 上准备 1.1.13 自用版修复文件

在 Windows x64 构建机使用 Node.js 24 和 PowerShell。以下命令从仓库根目录运行。它们只需 Node.js，输出目录必须尚不存在。若已保留原签名清单和两个原包，将 `--github` 替换为该目录。在线模式只在 `pico-internal` 仍为 1.1.13 时适用。

```powershell
$Overlay = Join-Path (Get-Location) "pico-self-1.1.13-overlay"
node .\desktop\scripts\self-release.mjs port --github "$Overlay"
if ($LASTEXITCODE -ne 0) { throw "Cannot prepare the verified 1.1.13 source files" }
node .\desktop\scripts\fix-guard.mjs self-overlay "$Overlay"
if ($LASTEXITCODE -ne 0) { throw "Unexpected source files" }
```

`self-overlay` 只核对独立输出目录内 `main` 下的 10 个源文件。请在原自用版构建工程的新分支中审查后合入，勿将这些文件直接复制到安装目录。只具备公开工程时可以构建公开版本，但不能按此流程生成原自用渠道的可安装更新。

签名仍在原发布环境执行。将 `$NewPair` 设为新签名清单和两个新包所在的目录，`$ApprovedSha` 设为已经审定的实际主分支提交。在原上传操作之前执行以下命令，失败时停止。Windows 打包不依赖 Mac 的 Developer ID。原自用渠道仍要求清单同时包含两端的发行信息。

```powershell
if (-not (Test-Path -LiteralPath $NewPair -PathType Container)) { throw "Missing signed update pair" }
if ($ApprovedSha -cnotmatch "^[0-9a-f]{40}$") { throw "Missing approved main commit" }
node .\desktop\scripts\self-release.mjs check "$NewPair" 1.1.13 "$ApprovedSha"
if ($LASTEXITCODE -ne 0) { throw "Do not publish this update" }
```

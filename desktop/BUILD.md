# 从源码构建 Pico

以下步骤面向维护桌面程序的开发者。安装和使用请参阅 [Pico 使用指南](Pico-使用指南.md)。

## 浏览器测试与原窗口

Pico 的 Web 派单默认沿用本机已登录的浏览器、用户配置和原窗口。工作会话先定位原业务页。确实缺页时，才在同一窗口打开普通后台标签。断线后先检查页面现场。换电脑时，各台机器沿用各自的登录和扩展授权。

对已经登记的 `playwright-extension`，Pico 检查浏览器、用户配置、后台模式、命名会话和恢复参数。配置一致时新派单可直接使用该扩展。若登记缺失、冲突、被停用或使用其他连接方式，保留已有桌面接单流程。已被领取的任务留给原会话。自用版的内置连接器优化了后台稳定性检查，仅在 Pico 命名的扩展恢复会话未指定等待值且未使用配置文件时缩短默认等待。外部安装的扩展客户端由本机管理，构建不会改写它。

Pico 内置上述规则。若还希望独立的 Codex 会话采用相同约定，可在对应电脑的仓库根目录运行以下命令。第一条仅检查，第二条合并到 `CODEX_HOME` 下的 `AGENTS.md`，未设置该变量时使用当前用户的 `.codex` 目录。安装脚本仅需 Node.js 24，保留其他指令，不读取或迁移浏览器凭据。

```sh
node desktop/scripts/install-browser-rules.mjs --check
node desktop/scripts/install-browser-rules.mjs --install
```

运行 `npm --prefix desktop test` 验证浏览器选择、接单竞争和后台元素稳定性。使用两端已签名的基线包时，还可运行 `node desktop/scripts/browser-stability.test.mjs <基线目录>` 验证内置连接器。实际升级需发布并安装对应渠道的更新。

## 自用版 1.1.15 双端增量更新

常规更新只需 Windows 发布机。在已配置发布身份的 Windows x64 电脑上，使用 Git、Node.js 24、npm 和已通过 GitHub CLI 登录的原发布账号。在仓库根目录运行以下命令。最后一条命令会向自用渠道发布，只有获得发布授权并通过验收后才能执行。

```powershell
git switch main
if ($LASTEXITCODE -ne 0) { throw "Cannot switch to main" }
git pull --ff-only origin main
if ($LASTEXITCODE -ne 0) { throw "Cannot update main" }
npm --prefix desktop run self:release
if ($LASTEXITCODE -ne 0) { throw "Check the release log before retrying" }
```

这条命令自动生成 Mac 应用的本地签名、Windows x64 和 Apple Silicon 的增量包。随后用原自用版身份签发更新清单，上传两端包并回读，最后切换 `pico-internal` 的 `Pico-internal.json` 并从客户端入口复核。仅合并 Git 提交或上传代码不会让其他机器收到更新。使用 GitHub 渠道的自用版客户端在清单生效后可检查更新。选择共享目录的客户端从已指定的目录读取同版签名清单和两端增量包。公开版、Intel Mac 和首次安装不走这条路径。

### 只构建或分阶段执行

这套自用版脚本只使用 Node 标准库和仓库源码，无需额外的完整 Windows 或 Mac 构建缓存。默认从同一 GitHub 发布页读取原始的 1.1.13 双端增量包，依据仓库中留存的签名清单验证。必须保留该版本的两个 `.pico` 资产。使用离线基线时，在命令末尾添加 `-- --base "D:\PicoBase"`，目录内须有 `Pico-1.1.13-win32-x64.pico` 和 `Pico-1.1.13-darwin-arm64.pico`。

| 从仓库根目录执行 | 结果 |
| --- | --- |
| `npm --prefix desktop run self:build` | 生成候选包、Mac 本地签名和 `build-info.json`，不签发更新清单，不上传。 |
| `npm --prefix desktop run self:sign` | 在干净的 Windows main 上重新构建并签发清单，输出适合在隔离目录验收的同版文件，不上传。 |
| `npm --prefix desktop run self:publish -- --signed "D:\PicoSigned"` | 复建并逐字节核对指定目录的两个包，复验清单签名、main 提交、版本和两端升级起点，再发布。 |
| `npm --prefix desktop run self:release` | 在原 Windows 发布机执行完整构建、签名、上传和回读。 |

构建默认使用 `desktop/dist/self-v1/` 下的新目录。构建或签名时可用 `-- --out "D:\PicoSigned"` 指定一个不存在的新目录。只把两份 `.pico` 和已签名的 `Pico-internal.json` 用作共享更新目录的更新输入。请先放入两份包，最后替换清单。不要分发候选目录作为安装程序。

### 原发布机的一次性配置

- GitHub CLI 需要对当前仓库的发布资产有读写权限。脚本校验仓库 ID、main 分支头、原自用发布 ID 和旧清单，不修改其他 Release、Git 标签或公开更新渠道。只有 `self:release` 和 `self:publish` 会上传。
- 沿用原自用版 Ed25519 身份。原账号可以在本机配置 `PICO_SELF_SIGNER` 指向受信的外部签名工具绝对路径（`.exe` 或 `.mjs`）。工具从标准输入接收原始字节 `PICO-INTERNAL-PAIR-V1`、一个 LF 和 UTF-8 payload，无尾随换行。标准输出只返回 64 字节签名的标准 Base64。签名工具应位于仓库以外。
- 若原密钥确实是 Pico 既有的 Windows DPAPI 格式（当前用户、附加熵 `Pico v1`、PKCS#8 DER），可单独配置 `PICO_SELF_DPAPI` 指向该本机 `.dpapi` 文件。两种配置只选一种。不要在仓库、命令行、日志或聊天中放入私钥、令牌或解密内容。
- 签名不匹配时流程在上传前停止。不要运行公开版的密钥初始化命令，不能通过换公钥使已安装的 1.1.13 信任新身份。缺失原签名权限时只能生成未发布的候选包。

### 更新正确性和恢复

签名清单绑定仓库、`refs/heads/main`、实际提交和两端包摘要。更新器按操作系统选择包。1.1.15 增加从 1.1.14 的升级路径，保留基线支持的旧版本。旧客户端逐块复核原文件和新增内容，重建后再切换应用。Mac 自用版使用原有的本地签名策略，不能用于对外分发。

发布前会校验旧清单及已发布的两个包，检查复用的每一个块。若已有同名但摘要不同的文件，停止并保留现场。新包读回正确后才将旧清单保留为带版本号的文件，再启用新清单。切换失败会尝试恢复旧清单。若 GitHub 已接受操作后连接中断，用同一份签名目录重试 `self:publish`，流程会核对资产后再决定是否继续。切换并非原子操作，期间客户端可能暂时查不到新清单。若 API 已成功而客户端入口尚未同步，只重试只读核验。

```powershell
$ApprovedSha = git rev-parse HEAD
if ($LASTEXITCODE -ne 0 -or $ApprovedSha -cnotmatch '^[0-9a-f]{40}$') { throw "Missing main commit" }
node desktop/scripts/self-release.mjs check --github 1.1.13 "$ApprovedSha"
if ($LASTEXITCODE -ne 0) { throw "Live update not confirmed" }
```

核对时需要使用实际发布对应的 main 提交。仅检查本地签名目录，将 `--github` 换成对应目录。发布后的客户端入口回读能验证线上清单和两份包。记录真机升级结果时需另行在隔离环境核对签名、重启、版本号、原有任务及原标签恢复。不要在工作中的安装目录试装。

### 后续版本如何自动生成 Mac 本地签名

常规版本更新和已支持的应用模块变动均由 Windows 的 `self:release` 完成。无需运行 Mac、远程登录 Mac 或逐版提交签名记录。同一生成步骤也用于 `self:build`、`self:sign` 和 `self:publish` 的复建校验。

| 签名 | 用途 | 由谁完成 |
| --- | --- | --- |
| Mac 应用本地签名（ad hoc） | 让原自用版更新器验证还原后的应用内容 | Windows 构建脚本按本次文件重新生成，Mac 客户端仍执行系统严格校验 |
| 自用更新清单签名（Ed25519） | 让两端识别可信发布者、版本、提交和增量包摘要 | Windows 上原有的授权签名身份 |

仓库里的 `desktop/scripts/self-mac-seal.json` 是经 Apple 工具核验的固定 1.1.14 模板，`macSealSHA256` 锁定其内容。正常更新保留这两个值。构建器校验主程序和四个辅助程序的标识、代码页和权限，按新版本及文件内容重新生成资源清单、辅助程序引用和签名摘要。它不改变原生指令或权限。模板、文件清单或受保护的修复不匹配时，打包会在上传前停止。

**准备发布提交。** 在同一仓库维护 Windows 和 Mac 的共同改动。修改版本时同步更新 `desktop/package.json`、锁文件、`desktop/main/release-notes.mjs` 和 `desktop/scripts/self-inputs.json` 中的 `previous`（线上自用渠道上一个版本）。与基线一致的共用模块可直接更新，新增共用模块需登记在 `additional` 并纳入源码清单。渠道实现不同的文件需先单独移植和复核。不要提交用户数据、运行日志、安装目录或本机密钥。

**适用范围。** 当前模板适用于自用版原生容器、1.1.13 的受信任基线、Windows 等宽版本字段和 Apple 芯片 Mac。更换 Electron、原生组件、架构、权限、签名布局或改变版本字段宽度时需重新审定相应基线。Mac 原生模板变更需在 Apple 芯片 Mac 上重新验证。公开发行使用独立的 Developer ID 签名和公证流程。

**验证。** 在 `desktop` 下运行 `npm ci` 和 `npm test`。另用 `node scripts/self-build.test.mjs --github` 或传入双端基线包目录，验证当前版本和临时后续版本的签名、文件内容及升级路径。测试不发布。需要对照原生结果时，可在 Apple 芯片 Mac 从仓库根目录运行 `npm --prefix desktop run self:mac -- /Applications/Pico.app ./comparison.json`。命令在临时副本上比较 Apple 签名和跨平台输出，再独立重建并严格验签。比较文件仅供核验，不覆盖固定模板。

## 公开版构建环境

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

## 公开版发布原理

完整包内有分组索引及独立压缩的数据块。更新器验证签名，再读取指定的 HTTP 字节范围。它在新目录准备并校验文件，通过后才切换版本。服务器忽略分段请求时更新器会停止下载。自建分发渠道应配置自己的仓库、更新公钥和签名密钥。签名私钥不在源码或安装包内。

Pico HUD 与工作台共享渲染进程。构建缓存的 `hud-src` 使用上游 0.6.6 的提供方图标和许可文件，无需下载独立 HUD 安装程序。第三方软件和资源的原始署名及许可证随安装文件保留。

## 构建公开版 Mac 桌面端

Apple 芯片版与 Windows 共用应用代码、运行概览、九个工作台页面、灵动岛和接单服务。打包前从同一修订构建完整 Windows 镜像，使用不含用户数据的目录，保留 `.pico-index` 和运行环境。`IMAGE` 为该镜像根目录，`ASSETS` 为已有的独立构建缓存目录。以下命令以 `desktop` 为工作目录。

```sh
node scripts/check-public.mjs
node scripts/portable-mac.mjs "$IMAGE" "$ASSETS/portable.rt"
python3 scripts/fetch-mac.py "$ASSETS"
python3 scripts/fetch-mac.py "$ASSETS" --offline
name="Pico-1.1.15-macOS-arm64-unsigned.zip"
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
python3 scripts/release-mac.py "$ZIP" --arch arm64 --sha256 "$SHA256" --identity "$IDENTITY" --notary-profile "$PROFILE" --out ./Pico-1.1.14-macOS-arm64.zip --dmg ./Pico-1.1.14-macOS-arm64.dmg
```

正式发布前在干净 Mac 上验证安装的应用，运行 `smoke-mac.py` 时去掉 `--local-preview`。Mac 自动更新使用独立渠道和对应架构的签名清单。在已有发布密钥的 Windows 构建账号下，将公证后的 ZIP 与同名 `.release.json` 放进独立目录，执行 `node scripts/mac-manifest.mjs Pico-1.1.14-macOS-arm64.zip arm64 1.1.14`，复核清单与分块索引。工具不会上传文件。版本号应高于目标客户机当前版本才会触发自动升级。预览包禁止作为自动更新包发布。

## 合并后如何验证五项修复

[PR #6](https://github.com/1658529786-lang/Pico-Desktop/pull/6) 处理主会话接续、后继派单、资源等待、报告收尾和原标签恢复。公开源码和自用增量版使用不同的浏览器适配器。两个渠道共用测试，分别核对 10 个相关模块。下面的命令以 `desktop` 为工作目录。

### 公开工作台

- `npm test` 包含源码检查和常规回归。`scripts/build.mjs` 在复制前后核对模块，`scripts/package.mjs` 也检查已有 Windows 镜像，包括 `--skip-build`。`scripts/package-mac.py` 在创建 ZIP 之前用 Node 24 检查所选 Windows 镜像中的应用文件。
- `scripts/fix-baselines.json` 记录已复核的文件摘要。修改受保护文件时，先检查实际差异，分别在目标渠道上运行下列回归并复核两端镜像，再提交对应渠道的新摘要。不要用候选文件自动改写基准，也不要将一个渠道的文件直接覆盖到另一个渠道。
- Node 脚本按原始文件字节比较，须保留仓库的换行规则。只改没有受保护的文件或新产品版本号不会触发这项检查。

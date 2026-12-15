# Pico

Pico 是一个 Windows x64 桌面测试工作台。把 PRD 拖到任务中心，点「运行」并确认所需终端。Pico 通过本机 Codex 自动分发就绪的执行单、核对回执并汇总进度。需要补选或移除设备时，可以让 Codex 对照原始 PRD 重新分析。

微信开发者工具只在用户授权后按需下载，装好后会重新检查登录、项目和调试连接。软件与团队项目分开发布，团队用例、业务资料及私人凭据均留在受控环境。

[下载最新版本](https://github.com/1658529786-lang/Pico-Desktop/releases/latest) · [使用指南](desktop/Pico-使用指南.md)

## 安装与升级

1.0.5 起，自动提测需要安装并登录 Codex 桌面端。Pico 先以需求名称建立会话分组，再打开对应的主会话与执行会话。可从「需求会话」返回原始记录。更新后如果有旧单尚未认领，点击「继续运行」即可核对原有队列。

首次使用请下载文件名以 `Full.exe` 结尾的完整安装包。安装程序包含桌面应用、本地通用项目、文档处理工具、Codex 命令行和设备工具。工作区可放在可写的本地磁盘。首次与 Codex 连接时使用自己的账号。Web、移动设备和各业务系统仍需要相应权限。

已经安装旧版的用户可以运行同一发布页的 `Setup.exe`。如果 1.0.1 至 1.0.3 提示组件占用，请先保存工作，等本地任务结束或手动停止，从系统托盘退出 Pico，再运行小型升级程序。它会联网获取变动的文件和数据块。无需批量关闭 Node、Codex 或独立 ADB。若安装目录或运行组件损坏，请用完整包修复。

1.0.4 起，在「任务中心」可暂停和继续由 Pico 启动的提测。删除的任务可从本机回收站恢复，原始文件和报告均保留。更新到后续版本时，点击「重启更新」并确认，Pico 会先保存进度、关闭自己启动的服务，再安装。已领取的派单会先结束，其他程序或设备仍在工作时按提示处理。

自 1.0.4 起，Pico 启动时检查新版，运行或驻留托盘期间每小时检查。发现已签名的新版本后，同一版本只提醒一次。点击 Windows 通知或窗口顶部的版本提示可查看更新进度。完全退出后，下次启动时再检查。自动检查可在「偏好设置 → 软件更新」中关闭。下载和验证不需要 GitHub 登录。请保存工作后点击「重启更新」。命令行可使用 `Get-FileHash -Algorithm SHA256` 对照发布文件旁的校验值。更新清单另有 Ed25519 签名，Windows 安装程序尚未使用 Authenticode 签名。

从 1.0.6 起，在「偏好设置 → 软件更新」的「更新内容」中可以查看新版变化，也可以选择 1.0.5 及之后已收录的版本。当前版本和历史说明随应用保存，离线也可查看。切换说明不会改变正在下载的版本。

## 本地与团队

- 公开仓库只包含桌面应用、通用空白工程和构建代码。可以先不连接 GitLab，直接管理设备、登记需求并通过 Codex 执行本地验证。本地执行记录需人工复核。
- 使用内置项目的团队成员可在欢迎页或偏好设置输入自己的 GitLab 个人令牌。使用团队授权的私有项目和已签名的执行组件获取用例、规则与脚本。已选择的外部工作区由使用者自行维护。
- 知识笔记与测试项目分别同步。个人修改和执行记录留在本机，笔记需主动选择并确认提交。请勿将密钥、用例、原始需求、运行输出或真实设备截图放入本仓库或公开问题区。
- Windows 当前用户加密保存已登记的凭据。工作区、下载后的团队资料和原始附件需要由用户自行保管。移除令牌不会清除本地项目。

## 构建

开发环境使用 Windows x64、Node.js 24、npm、7-Zip、.NET Framework 4.x 编译器及 NSIS。普通安装用户直接使用发布页中的程序。构建须单独准备脚本中按摘要锁定的第三方归档、授权文件及构建工具。

构建缓存可通过 `QAH_BUILD_CACHE` 指定。单独配置 `QAH_VENDOR`、`QAH_ANDROID_SDK`、`QAH_7ZIP` 可指定组件归档、SDK 与 7-Zip 的路径。请使用空白缓存或自己的专用构建缓存。

1. 运行 `npm ci --prefix desktop`。按 `desktop/scripts/runtime.mjs` 中的文件名和摘要准备 Electron、Node、MinGit、go-ios、pnpm、JDK、Maven、Python 与会话组件，按 `desktop/runtime/tools.lock.json` 提供额外工具。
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

界面使用 Pico HUD 品牌。第三方软件和资源的原始署名及许可证随安装文件保留。

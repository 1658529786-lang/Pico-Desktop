# Pico

Pico 是一款 Windows 桌面测试工作台。提交 PRD，确认测试设备，Pico 就会把用例分发给 Codex。每个需求都有自己的会话、执行记录和报告，方便你查清哪些用例已通过、哪些还在等，以及结论来自哪份证据。

[下载 Windows x64 版](https://github.com/1658529786-lang/Pico-Desktop/releases/latest) · [使用指南](https://github.com/1658529786-lang/Pico-Desktop/blob/main/desktop/Pico-使用指南.md) · [从源码构建](https://github.com/1658529786-lang/Pico-Desktop/blob/main/desktop/BUILD.md)

## 自用版 1.1.14 构建与发布

1.1.14 包含任务自动接续、资源等待、报告收尾和浏览器原标签恢复修复。维护者在配置好原签名身份的 Windows 发布机上，拉取最新 main 并执行 `npm --prefix desktop run self:release`，即可生成并发布 Windows x64 与 Mac arm64 增量更新。常规版本和共用模块更新会自动生成 Mac 本地签名，无需逐版操作 Mac。详见[自用版构建与发布](https://github.com/1658529786-lang/Pico-Desktop/blob/main/desktop/BUILD.md)。

源码版本与已发布安装包分别维护。自用版客户端以 [pico-internal](https://github.com/1658529786-lang/Pico-Desktop/releases/tag/pico-internal) 的签名清单为准。

## 公开版 1.1.7 更新

- 配置后，Pico 可随桌面端启动接单服务，接收需求与技术文档，回传缺陷并跟进复测。[上游接口清单与示例](desktop/Pico上游接口对接文档.md)
- 准备阶段复用有效的检查结果和匹配的浏览器页面。任务详情展示各阶段耗时，灵动岛和最近任务按需求归组。
- Axure 原型支持读取首屏外元素。用例列明通过标准，需求疑问单独汇总。

已有用户可在 Pico 中检查更新。首次安装 Windows x64 版可下载 [完整安装包](https://github.com/1658529786-lang/Pico-Desktop/releases/download/v1.1.7/Pico-1.1.7-Windows-x64-Full.exe)。本次发布提供 Windows 安装程序，Mac 适配代码供开发验证。

## Pico 解决哪些问题

| 测试时遇到的问题 | Pico 怎么处理 |
| --- | --- |
| 需求散在文档、表格和截图里 | 粘贴正文、链接或截图，也可以拖入 Word、Excel、PDF 等附件。Pico 整理验收项，列出要测的终端。 |
| 开测后才发现手机离线、浏览器被占用 | 开测前查看浏览器、Android 真机、iPhone 和微信开发者工具的状态。漏选了终端，可以补选并让 Codex 重新分析。 |
| 每条用例都要复制指令、找聊天窗口 | 确认后自动派单。主会话和执行会话按需求归组，点击即可回到对应的 Codex 会话。 |
| 一个环节卡住，其他用例也跟着等 | 先测已就绪的用例。等设备上线或完成登录后，从原任务继续，已有结果和证据保留。 |
| 反复切窗口才能知道测到哪一步 | 桌面浮窗显示当前步骤和设备。打开任务即可逐项查看结果、阻塞原因和证据。 |
| 换电脑后用例和脚本版本不一致 | 连接团队 GitLab 后，内置项目会检查用例、Skill 和脚本更新。团队知识库独立同步，遇到冲突保留本地修改。 |

## 发起第一次测试

安装 Pico 并登录 Codex 桌面端。打开「任务中心 → 新建提测」，放入 PRD，点击「运行」。核对环境、设备、部署和订单使用范围后点击「确认并开始」。默认仅使用已有订单。

从 1.1.0 起，Pico 发起的 Codex 提测会话默认使用完全访问。它可以联网、执行命令和读写项目目录外的文件，操作前不会逐条询问。请使用可信项目和材料。网站登录与企业权限仍由本人授权，其他 Codex 会话的设置保持不变。

公开安装包附带空白项目。使用团队用例时，需连接有项目读取权限的 GitLab 账号。

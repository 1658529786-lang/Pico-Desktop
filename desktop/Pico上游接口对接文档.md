# Pico 上游接口清单 · v1.0

## 上游调用 Pico · 6 个接口

基址 `https://{Pico域名}/api/v1`。所有请求带 `Authorization: Bearer <Pico 入站令牌>`。

POST 另带 `Content-Type: application/json`、`Idempotency-Key: <唯一值>`。每次新操作换键，超时重试保持原键和原请求体。`202` 表示已受理。

| 用途 | 方法与相对路径 | 请求参数 | 成功响应 |
| --- | --- | --- | --- |
| 首次提测 | POST `/test-requests` | `requestId`、`projectKey`、`subject`、`environment`、`documents`、`builds` | 202 · 返回 `testId`、`requestId`、`round`、`status` |
| 修复后复测 | POST `/test-requests/{testId}/rounds` | `WAITING_FIX` 时传 `previousRound`、完整 `builds`、`fixes` | 202 · 原 `testId`，轮次加一 |
| 补资料或恢复 | POST `/test-requests/{testId}/context` | `BLOCKED` 时传 `round`，另传完整 `documents` 或 `builds`，至少一组。版本、提交和分支保持不变 | 202 · 原轮次继续 |
| 查询进度 | GET `/test-requests/{testId}` | 路径参数 `testId` | 200 · `round`、`status`、`finalResult`、`blocker`、`reportUrl` 等 |
| 查询缺陷 | GET `/test-requests/{testId}/defects` | 路径参数 `testId` | 200 · `items`，含缺陷编号、状态、步骤和证据 |
| 补拉事件 | GET `/test-requests/{testId}/events?after=0` | `after` 为已处理的最大序号，首次为 0 | 200 · `items`、`nextAfter`、`hasMore` |

## 提测和复测参数

| 字段 | 取值要求 |
| --- | --- |
| `requestId`、`projectKey` | 上游唯一单号、约定项目编号。保存首次响应的 `testId`，后续用它查询和复测。 |
| `subject`、`environment` | 一个已登记的业务主体。环境填 `qa` 或 `stage`。 |
| `documents[]` | 至少一份 `prd` 和一份 `technical`。每项传 `type`、`version`，再从正文 `text` 与已登记的 HTTPS 地址 `url` 中选一。已开通的 Axure 链接另传 `format: "axure"`。 |
| `builds[]` | 传完整组件清单，组件不得重复。每个组件传 `component`、`repository`、`commit`（40 位小写十六进制）。`branch`、`deploymentId` 选填，已部署时提供部署编号。复测保留原组件和仓库，修复组件须换提交，不得沿用旧部署编号。 |
| `previousRound`、`fixes[]` | 当前轮号从 1 开始。本次每个修复项传 `defectId`、`fixNote`，仅提交 `OPEN` 或 `REOPENED` 的缺陷，编号不重复。 |

首次选填 `scope`、`testNotes`。复测选填 `changeSummary`、`documents`，更新文档时传完整集合。

## 上游提供 · 1 个回调接口

`POST <上游固定 HTTPS 地址>`。上游提供回调地址和独立令牌。Pico 发送 JSON，携带 `Authorization: Bearer <上游回调令牌>` 和 `X-Pico-Event-Id: <eventId>`。

请求体含 `eventId`、`type`、`testId`、`requestId`、`round`、`sequence`、`occurredAt`、`data`。按 `eventId` 去重，同一任务按 `sequence` 排序。保存后返回 `204` 或其他 `2xx`，重复事件也返回成功。

| 事件 type | 上游处理与 data 字段 |
| --- | --- |
| `test.started` | 本轮已开始执行，受测版本见 `builds`。 |
| `test.blocked` | 按 `reason`、`resumeCondition` 补资料或等待恢复。 |
| `defect.reported` | 按 `defectId` 建缺陷，状态 `OPEN`。 |
| `defect.reopened` | 原缺陷复测失败，状态 `REOPENED`。 |
| `defect.verified` | 单个缺陷验收通过，状态 `VERIFIED`。 |
| `round.completed` | 查看 `roundResult`、`reportUrl`。`status=WAITING_FIX` 时修复后提交复测。 |
| `test.passed` | 最终验收通过，`finalResult=PASSED`。发布由上游决定。 |

缺陷内容在 `data` 中，包含 `defectId`、`status`、`severity`、`title`、`component`、`caseId`、`steps`、`expected`、`actual`、`evidenceUrls`、`firstSeenRound`、`updatedRound`，如有复测结论，`verification` 含 `round`、`actual` 和 `evidenceUrls`。

`round.completed` 和 `test.passed` 共同返回 `status`、`roundResult`、`finalResult`、`builds`、`reportUrl`、`coverage` 和 `defectCounts`。待修复时，前三项依次为 `WAITING_FIX`、`FAILED`、`PENDING`。当 `round.completed` 表示通过或收到 `test.passed` 时，三项均为 `PASSED`，每个 `builds[].deploymentId` 必填，并返回 `releaseAuthorized=false`。

`coverage` 含 `total`、`passed`、`failed`、`blocked`、`pending`。`defectCounts` 含 `total`、`open`、`pendingRetest`、`reopened`、`verified`。

## 联调示例

以下沿用同一笔提测。域名、项目、主体和版本信息请替换为实际值。

### 首次提测请求体

```json
{
  "requestId": "REQ-20261221-042",
  "projectKey": "clinic",
  "subject": "海南",
  "environment": "qa",
  "documents": [
    {
      "type": "prd",
      "url": "https://docs.example.com/REQ-20261221-042/prd-v3",
      "version": "3.0"
    },
    {
      "type": "technical",
      "url": "https://docs.example.com/REQ-20261221-042/design-v2",
      "version": "2.0"
    }
  ],
  "builds": [
    {
      "component": "clinic-web",
      "repository": "https://git.example.com/clinic/clinic-web.git",
      "commit": "1111111111111111111111111111111111111111",
      "branch": "qa"
    }
  ],
  "scope": "运营 Web 的收藏与取消收藏",
  "testNotes": "仅使用已授权的 QA 测试样本。"
}
```

### Pico 受理响应（HTTP 202）

```json
{
  "testId": "tst_00042",
  "requestId": "REQ-20261221-042",
  "round": 1,
  "status": "QUEUED"
}
```

### Pico 向上游推送缺陷

```json
{
  "eventId": "evt_00042_3",
  "type": "defect.reported",
  "testId": "tst_00042",
  "requestId": "REQ-20261221-042",
  "round": 1,
  "sequence": 3,
  "occurredAt": "2026-12-21T14:25:00+08:00",
  "data": {
    "defectId": "DEF-001",
    "status": "OPEN",
    "severity": "P1",
    "title": "保存收藏后列表未更新",
    "component": "clinic-web",
    "caseId": "CASE-001",
    "steps": ["进入详情并点击收藏", "返回收藏列表"],
    "expected": "列表中出现本次收藏",
    "actual": "列表为空",
    "evidenceUrls": ["https://qa.example.com/evidence/tst_00042/1/DEF-001"],
    "firstSeenRound": 1,
    "updatedRound": 1
  }
}
```

### 修复后提交复测请求体

```json
{
  "previousRound": 1,
  "builds": [
    {
      "component": "clinic-web",
      "repository": "https://git.example.com/clinic/clinic-web.git",
      "commit": "2222222222222222222222222222222222222222",
      "deploymentId": "qa-web-101",
      "branch": "qa"
    }
  ],
  "fixes": [
    {
      "defectId": "DEF-001",
      "fixNote": "返回列表时刷新收藏状态。"
    }
  ],
  "changeSummary": "修复收藏列表缓存。"
}
```

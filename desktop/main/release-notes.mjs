// Public copy only. Empty releases use the short maintenance message.
// Keep earlier versions here for offline access after an upgrade.
const history=new Map([
  ['1.1.5',[
    '小程序按本轮主体和环境取得对应前端。微信开发者工具自动信任已核实的测试工程，模拟器自动处理定位等原生授权。',
    '环境故障交由 Codex 按需排查，同一故障合并处理。恢复后沿原任务继续，历史取消单单独统计。',
    '保留拖动灵动岛时的尺寸和展开状态。'
  ]],
  ['1.1.4',[
    '修复拖动灵动岛时窗口忽大忽小的问题。松开鼠标后，灵动岛保持拖动前的展开或收起状态。'
  ]],
  ['1.1.3',[
    '粘贴需求链接后由 Codex 桌面端读取。优先复用已登录的 Chrome 或 Edge，支持定位原型页并保留提测说明。',
    '正文已读全时，示例图片里被遮挡的无关字段不影响登记。',
    '修复接单会话休眠和重新读取时报浏览器未连接的问题。文档权限、内容不完整和连接异常分别提示。'
  ]],
  ['1.1.2',[
    '新增交互方式'
  ]],
  ['1.1.1',[
    '已接单的会话显示执行中。收到回执后自动继续原任务，需要本人操作时显示原因和具体步骤。',
    '验收项可以搜索和筛选。先看业务标题、验证内容和派单进度，展开查看原文与编号。',
    '运营 Web 测试只使用 Codex 桌面端已授权的普通浏览器。优先接回原页，缺少可用标签时在原窗口按任务分组。',
    '从任务进度打开桌面执行会话即可继续。Pico 不会另开登录窗口。修复外置 HUD 导致的升级误报。',
    '本次更新包含新版 Pico HUD、首次运行检测、提测链接识别和更新前保存任务。Pico 提测会话默认完全访问，命令免逐次审批，请仅使用可信项目。'
  ]],
  ['1.1.0',[
    '桌面进度并入 Pico HUD。一个灵动岛显示任务、会话和待办，显示方式与提醒统一在 Pico HUD 内设置。',
    'Pico 内置会话概览，移除了独立 HUD 及常驻的中转进程。',
    '重启更新时先保存提测进度，自动退出占用文件的 Pico 组件。修复部分电脑反复提示安装目录被占用的问题。',
    '首次使用时自动检查数据目录、运行环境、浏览器和 Codex 登录状态。可在「偏好设置 → 本机检测」复查并复制脱敏结果。',
    'Pico 发起的材料分析、提测和续跑默认完全访问，命令、联网及文件操作免逐次审批。仅对本次任务生效，请使用可信项目。',
    '提交文件库链接时，首次就将文档正文、表格和补充说明交给 Codex。支持链接与中文连写，PMS 优先复用已授权浏览器。',
    '阅读需求、登录和接续测试优先复用原浏览器，后台操作不抢鼠标。修复部分运营入口协议被改写和重复打开验证页的问题。',
    '开测前按业务入口识别终端。调整设备时会复核最新验收项，保留只读和按需准备 QA 订单的限制。',
    '修复浏览器保留窗口后，执行会话已交回结果、任务却一直显示运行中的问题。',
    '需要本人登录时保留原稿。登录后可在原任务继续读取，网络连接和文档权限问题分别提示。'
  ]],
  ['1.0.8',[
    '用例库按用户端和运营后台分类，支持按业务模块、渠道、主体与环境筛选，能直接搜索操作和预期结果。',
    '详情展示核对目标、开始前的准备和每一步的页面表现。预览和个人运行只处理选中的一条用例。',
    '内部检查保留给正式提测和回归。'
  ]],
  ['1.0.7',[
    '用例库单条运行需要手动登录时，可在执行结果或「任务中心 → 需处理」中点「继续任务」。',
    '重启 Pico 后仍可继续原任务。只重新核验选中的用例，保留历史结果，已完成的关联用例不会重复运行。'
  ]],
  ['1.0.6',[]],
  ['1.0.5',[
    '提交 PRD 并确认设备后，Pico 会自动把任务发给 Codex，无需复制指令。',
    '在「Codex 会话」里按需求查看主会话和执行会话，继续任务时可回到原会话。',
    '修复部分 Windows 环境下因无法读取个人配置而接单失败的问题。',
    '任务进度按实际验收项统计，单条用例和知识回执会显示具体原因与待补内容。',
    '新建提测前会检查团队工程更新，遇到离线或本地修改时保留原文件。',
    '左上角显示当前版本，偏好设置移除了两个多余的登录开关。'
  ]]
]);
const maintenance=['修复了一些已知问题。'];

// The original Windows client accepts at most 6,000 base64url characters
// in the signed payload. Reserve space for the existing delta index.
export function readNotes(value){
  if(!Array.isArray(value)||!value.length||value.length>12)return;
  if(value.some(line=>typeof line!=='string'||!line.trim()||line.length>160||
    /[\u0000-\u001f\u007f-\u009f\u2028-\u202e\u2066-\u2069]/u.test(line)))return;
  const lines=value.map(line=>line.trim());
  if(Buffer.byteLength(JSON.stringify(lines))>2300)return;
  return lines;
}

export function notesFor(version){
  const lines=history.get(version);
  if(!lines?.length)return maintenance;
  if(!readNotes(lines))throw Error('请检查 Pico '+version+' 的更新内容，精简为 12 条以内的短句。');
  return lines;
}

export const archivedVersions=[...history.keys()];

// Public copy only. Empty releases use the short maintenance message.
// Keep earlier versions here for offline access after an upgrade.
const history=new Map([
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

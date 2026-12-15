import {createHash} from 'node:crypto';
import {posix} from 'node:path';
export const teamProject='health-ai/qa-knowledge';
export const teamServer='https://git.tgnsz.com';
export const teamUrl=teamServer+'/'+teamProject;
export const verifiedDir='UI自动化/知识沉淀/已核验业务';
export const mapName='系统业务知识地图.canvas';
export const marker='.qa-knowledge.json';
export const maxNoteSize=1024*1024;
export const sha=text=>createHash('sha256').update(text).digest('hex');
export const canonical=text=>text.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n');
export const blockedFolder=/^(?:copilot|logs?|node_modules|_pending|tmp|temp|vendor|private|outputs?|data|test-data|screenshots?|evidence|work|external|attachments?|backup|未命名|个人笔记|附件|账号|账号与凭证|原始证据|截图|原始记录|执行流水|凭据|本机配置)$/i;
export function validSegment(segment){
  return !!segment&&segment.length<146&&segment===segment.trim()&&!blockedFolder.test(segment)
    &&!/^(?:\.|con(?:\.|$)|prn(?:\.|$)|aux(?:\.|$)|nul(?:\.|$)|com[0-9](?:\.|$)|lpt[0-9](?:\.|$))|[. ]$|[<>:"|?*\\/\p{Cc}\p{Cf}]/iu.test(segment);
}
export function notePath(name,read=false){
  if(typeof name!=='string'||name.length>300||!name||posix.normalize(name)!==name)return false;
  if(read&&name===mapName)return true;
  if(!/\.md$/i.test(name)||name.split('/').length>16||!name.split('/').every(validSegment))return false;
  if(/(?:密码|私钥|登录态|个人令牌|患者名单|账号池|原始流水|\.env\b|\.pem\b|private-key|secret[-_.]|credentials?\.md$)/i.test(name))return false;
  return true;
}
export const checks=[
  ['账号或设备标识',/(?<![\d])(?:\+?86[- ]?)?1[3-9]\d{9}(?!\d)|\b00008[\da-f]{3}[-_][\da-f]{12,}\b|[a-z0-9.%_+-]+@[\w.-]+\.[a-z]{2,}\b|\bwx[0-9a-f]{16}\b/i],
  ['证件或业务长编号',/(?<![\da-f])\d{13,}[\dx]?(?![\da-f])/i],
  ['令牌或私钥',/\b(?:glpat-|gldt-|ghp_|gho_|github_pat_|sk-(?:proj-)?|AKIA|LTAI|xox[baprs]-)[\w.-]{8,}|-----BEGIN (?:\w+ )*PRIVATE KEY-----|eyJ[\w-]{6,}\.[\w-]{5,}\.[\w-]{4,}|(?:bearer|basic)\s+[\w.=-]{14,}|[A-Za-z0-9+]{96,}={0,2}/i],
  ['凭据字段',/(?:\b(?:appsecret|password|passcode|passwd|(?:access|refresh|private|session)[_-]?token|claimToken|api[_-]?key|secret(?:[_-]?key)?|authorization|cookie|sessionid|accesskeyid|privatekey|token)|密码|密钥|个人令牌|患者姓名|真实姓名|身份证号|收件人|登录账号)["']?\s*[:=：]\s*["']?(?!(?:read-host\b|无需|未提供|脱敏|未配置|示例|请输入|环境变量|process\.env|false\b|true\b|null\b|undefined\b|\*+|[xX]{3,}))[a-z0-9/+=_.%~-]{3,}/i],
  ['个人工作目录',/(?:[a-z]:[\\/]Users[\\/][^<%$\\/\s]|\/Users\/[^<%$/\s]|[a-z]:[\\/]MyConfiguration[\\/]|[\\/]WXWork[\\/]\d+)/i],
  ['携带身份信息的链接',/https?:\/\/[^/\s@]+@|[?&](?:token|secret|ticket|signature|session|sessionid|userid|unionid|openid|access_token|private_token|key|appsecret)=[\w+%./-]{4,}/i],
  ['嵌入内容或脚本',/<(?:script|iframe|object|embed|img|video|audio|form|svg)\b|\bon(?:error|load|click)\s*=|!\[\[|!\[[^\]]*]\(|(?:data|javascript|vbscript|obsidian|file):(?:text\/|\/{2}|image\/|alert\b)/i],
  ['配置或明细',/(?:\b(?:password|secret|session|key|cookie|token)\b[^=\n]{0,8}=\s*["'][^"'\s]{8,}["']|(?:患者姓名|收货地址|证件号|病历号|收货人|联系人|姓名|手机号|客户姓名|收件人)\s*[：:=]\s*["']?[\p{Script=Han}a-zA-Z0-9]{2,})/iu],
];
export function inspectText(name,text,extra=[]){
  if(!notePath(name,true))return [{reason:'路径不在共享范围',line:0}];
  if(typeof text!=='string'||!text.trim()||text.includes('\u0000')||text.includes('\uFFFD')||Buffer.byteLength(text)>maxNoteSize)return [{reason:'请使用非空 UTF-8 文件，最大 1 MB',line:0}];
  const issues=[],secrets=extra.filter(x=>typeof x==='string'&&x.length>3);
  for(const [line,body] of [name,...text.split(/\r?\n/)].entries()){
    if(secrets.some(value=>body.includes(value)))issues.push({reason:'与已保存的个人凭据相同',line});
    for(const [reason,re] of checks)if(re.test(body))issues.push({reason,line});
    if(issues.length>=20)break;
  }
  return issues;
}

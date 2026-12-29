import {sameBrowserRule} from './browser-session.mjs';
import {constants,createPublicKey,publicEncrypt,randomUUID} from 'node:crypto';
import {join,relative} from 'node:path';
import {lstat,readFile,realpath,unlink,open} from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';
import {loadConfig,dpapi,hash,atomic,inside} from './config.mjs';
import {localFolder} from './materials.mjs';
import {isId} from '../shared/schema.mjs';
import {webAccounts,webCode,webLabel,webSlot,webRoute,legacyLogin} from '../shared/web-accounts.mjs';

const regular=async (file,limit)=>{
  const stat=await lstat(file);
  if(!stat.isFile()||stat.nlink!==1||stat.size>limit||relative(file,await realpath(file)))throw Error('文件位置无效。');
  return readFile(file);
};
const cacheDirectory=home=>localFolder(home,'本地数据','web-login');
const pathFor=(folder,slot)=>join(folder,slot.id+'.dpapi');
const validCipher=(value,size)=>typeof value==='string'&&Buffer.from(value,'base64').length===size&&
  Buffer.from(value,'base64').toString('base64')===value;
const denied=()=>Error('登录目标与已登记的任务范围不匹配。请在本次任务中核对主体、环境和入口。');
export function parseLoginKey(encoded,expected){
  const data=Buffer.from(encoded||'','base64');
  if(!/^[a-f0-9]{64}$/.test(expected)||hash(data)!==expected||data.length>4096)throw Error('登录公钥与已登记的指纹不符，请核对项目配置。');
  const key=createPublicKey({key:data,format:'der',type:'spki'});
  if(key.asymmetricKeyType!=='rsa'||!key.export({type:'spki',format:'der'}).equals(data))throw Error('登录公钥不是有效的 RSA 公钥。');
  return key;
}
// Wire compatibility with Java Cipher.getInstance("RSA") used by this project.
export function rsaPassword(key,password){
  const bytes=Buffer.from(password,'utf8');
  try{
    if(!bytes.length||bytes.length>Math.ceil(key.asymmetricKeyDetails.modulusLength/8)-11)
      throw Error('密码长度超出登录接口支持范围，请核对后再试。');
    return publicEncrypt({key,padding:constants.RSA_PKCS1_PADDING},bytes).toString('base64');
  }finally{bytes.fill(0);}
}
async function lock(file){
  const unique=randomUUID();
  for(let i=0;i<160;i++){
    try{
      const f=await open(file,'wx',0o600);
      try{await f.writeFile(unique);}finally{await f.close();}
      return async()=>{if((await regular(file,128)).toString()===unique)await unlink(file);};
    }catch(e){
      if(e.code!=='EEXIST')throw e;
      const meta=await lstat(file).catch(()=>null);
      if(meta&&(!meta.isFile()||meta.nlink!==1))throw Error('本机登录缓存目录无效。');
      if(meta&&Date.now()-meta.mtimeMs>90000)await unlink(file).catch(()=>{});
      await delay(100);
    }
  }
  throw Error('另一项登录正在准备，请稍后重试。');
}
export async function cachedCipher({home,slot,key,username,password}){
  if(!webAccounts.includes(slot)||!username||!password)throw denied();
  const fingerprint=hash(key.export({format:'der',type:'spki'}));
  // The binding is sealed as well. No password hashes are stored in the clear.
  const binding=hash(JSON.stringify([1,slot.id,username,password,fingerprint]));
  const file=pathFor(await cacheDirectory(home),slot),size=Math.ceil(key.asymmetricKeyDetails.modulusLength/8);
  const unlock=await lock(file+'.lock');
  try{
    let old;
    try{old=await regular(file,32768);}catch(e){if(e.code!=='ENOENT')throw e;}
    if(old){
      try{
        const saved=JSON.parse((await dpapi('Unprotect',old)).toString());
        if(saved.binding===binding&&validCipher(saved.cipher,size))return saved.cipher;
      }catch{/* Corrupt or unreadable caches never authorize a login. */}
    }
    const cipher=rsaPassword(key,password);
    const sealed=await dpapi('Protect',Buffer.from(JSON.stringify({binding,cipher})));
    await atomic(file,sealed);
    return cipher;
  }finally{await unlock();}
}
export async function discardChangedLogins(home,before,after){
  const dir=await cacheDirectory(home);
  for(const slot of webAccounts){
    if(before?.workspace===after.workspace&&[slot.username,slot.password].every(k=>before?.values[k]===after.values[k]))continue;
    const file=pathFor(dir,slot);
    const unlock=await lock(file+'.lock');
    try{
      const info=await lstat(file).catch(e=>{if(e.code!=='ENOENT')throw e;});
      if(info?.isFile()&&info.nlink===1)await unlink(file);
    }finally{await unlock();}
  }
}
export function scopedLogin(config,scope,target){
  const slot=webSlot(target.subject,target.environment,target.system);
  if(!slot||!scope||webCode(scope.subject)!==slot.subject||scope.environment!==target.environment||
    target.id!==[slot.subject,slot.system,target.environment].join('.'))throw denied();
  if(!config.enabled.includes('web'))return null;
  const {values}=config;
  const username=values[slot.username]?.trim(),password=values[slot.password];
  if(username&&password?.trim())return {slot,username,password};
  if(!username&&!password&&target.id==='yc.consumer-admin.stage'&&values[legacyLogin[2]]&&values[legacyLogin[1]])
    return {slot,username:values[legacyLogin[2]],legacyCipher:values[legacyLogin[1]]};
  return null;
}
async function bindingForTask({home,root,taskId,target}){
  if(!home||!isId(taskId)||!root||!target)throw denied();
  const config=await loadConfig(home);
  if(!config?.workspace||relative(root,config.workspace)!=='')throw denied();
  const req=join(root,'outputs','tasks',taskId,'requirement.json');
  if(!inside(root,req))throw denied();
  const data=JSON.parse((await regular(req,6*1024*1024)).toString());
  if(data.taskId&&data.taskId!==taskId||data.id&&data.id!==taskId||data.picoStarter===1)throw denied();
  return scopedLogin(config,data.scope,target);
}
export async function interfaceLogin({root,taskId,target,publicKey,fingerprint}){
  const home=process.env.PICO_DATA_DIR;
  if(!['rsa','sso','token','cipher'].includes(webRoute(target.subject,target.environment,target.system)))throw denied();
  const login=await bindingForTask({home,root,taskId,target});
  if(!login)return null;
  const key=parseLoginKey(publicKey,fingerprint);
  const cipher=login.legacyCipher||await cachedCipher({...login,home,key});
  if(!validCipher(cipher,Math.ceil(key.asymmetricKeyDetails.modulusLength/8)))
    throw Error('旧版预发密文格式与登录协议不符，请在本机重新填写账号和密码。');
  return {username:login.username,cipher};
}
export const windowGuidance=sameBrowserRule+
  '网页操作集中在同一已授权窗口。先核对站点、身份、环境和资源占用，优先接回匹配的已授权原窗口、原标签和站内页签。'+
  '主会话只核对登记目录和派单资源，页面定位交给领单的执行会话。已核准的浏览器不为每个步骤重扫，先用当前会话的原标签引用，必要时只筛一次该浏览器的标签。每次操作前仍须核对页面与身份。'+
  '通过已授权的页面级工具在空闲标签后台操作与截图，不抢焦点、不切前台、不切换用户当前标签、不操作系统鼠标、键盘和剪贴板。'+
  '扩展清单缺页时仅在已有权限内只读核对可见桌面窗口。新标签过期不能代表原页过期。确无可用页时在同一已授权窗口和用户配置内打开普通后台标签。'+
  '工具不能在后台操作、用户正在输入或页面有未提交的内容时保留原页并说明恢复条件，不自行改用桌面代点，先做其他独立项。禁止复制登录态或读取用户资料目录。'+
  '换任务、切系统、接单和续跑都沿用该窗口。使用 Pico 已选择的原普通浏览器扩展，已登记且可用时默认使用 playwright-extension。禁止另开独立、临时、访客或无痕浏览器，不启动浏览器脚本。无法连接时保留原任务和页面，说明浏览器连接状态，不推断账号失效。'+
  '保留用户页面、未提交内容及待验证页。只收起或关闭本轮创建且已确认无待办的临时页，保持用户当前窗口不变。';
export function loginGuidance(scope){
  const subject=webLabel(scope?.subject);
  const scopeText=subject&&['qa','stage','product'].includes(scope?.environment)?
    '如涉及网页登录，仅使用本任务的'+subject+'、'+scope.environment+' 和指定后台的合法入口。':
    '如涉及网页登录，先核实任务主体、环境和指定后台。范围不明时不得猜测或尝试其他账号。';
  return scopeText+windowGuidance+
    (webCode(scope?.subject)==='yc'&&scope?.environment==='qa'?
      '银川 QA 严肃医疗运营后台使用 config/web-targets.json 登记的 HTTP 首页，不得改成 HTTPS。核对最终协议、主体与可用菜单。不得向 HTTP 页面自动填入或发送凭据，不绕过证书告警。':'')+
    'Web 页面仅由 Codex 桌面端的浏览器扩展操作。不得使用会另起浏览器的脚本。主会话按主体、平台、环境从 config/web-targets.json 匹配入口，不依赖个人书签。把登记的后台目标 ID 写进 requiredResources（browser:目标ID），按原单继续，无需用户再次确认。不得另建任务号或使用整单验证入口。'+
    '先用原窗口现有的有效登录态。遇到登录页，先复查同站、同环境、身份匹配的已登录原标签。扩展暂时断开时重新获取同一浏览器及标签，不能因单个旧链接失效重复打开登录页。'+
    '如果页面提供已授权账号的一键登录、继续使用当前账号或免密返回，直接使用匹配的入口。浏览器已自动填妥且当前安全站点与账号匹配时，可通过页面登录按钮继续，无须用户代点。不查看、抄录或输出密码。提交一次后等待页面响应并核对主体、身份和可见菜单，结果不明先回查，不能连续重试提交。'+
    '交接仅记录脱敏的窗口特征、菜单和待办。不能将自动提交当成通过。不要读取任何凭据、缓存、环境文件或凭据库。'+
    '只有确实需要本人协助时（缺少有效会话且无法自动登录、扫码、滑块、统一授权或验证码），保留原页，明确提示用户在哪个主体、环境和后台完成哪一步。不要要求用户修改开关、复制指令或提供密码、验证码或令牌。授权后核对登录结果，沿原任务继续。等待期间继续其他独立项。';
}

// Retain the legacy hook for signed projects. Browser sign-in belongs to the desktop chat.
export async function openManagedBrowser(){return 'desktop';}

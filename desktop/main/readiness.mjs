import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createHash} from 'node:crypto';
import {lstat,readdir,realpath,readFile} from 'node:fs/promises';
import {hash,readJson,inside,atomic} from './config.mjs';
import {mask} from './system.mjs';

// A negative portal mention is not a browser requirement. Keep other affirmative
// channels in the same sentence and actual dispatches authoritative.
const browserTerm='(?:(?:严肃医疗|消费医疗)?(?:运营|管理|财务|商家|结算|供应商|医疗)?后台|Web|H5|浏览器)';
const browserExclusion=new RegExp([
  '(?:无需|不需(?:要)?|不含|不测|不涉及|排除|不要求|不包含|跳过)\\s*(?:测试|核对|验证|访问)?\\s*'+browserTerm+'(?:端|测试)?',
  browserTerm+'(?:端)?\\s*(?:不在本次范围|暂不测试|无需验证|本次不测)'
].join('|'),'giu');
// Background references and value definitions describe where an item came
// from. Preserve explicit channel actions, actual criteria and dispatches.
export function channelText(text){
  if(typeof text!=='string'||!/(?:后台|管理端|运营端|B端|订单列表)/u.test(text))return text;
  const enumerated=/(?:枚举(?:值)?|可选值|字段取值|来源分类|类型说明)/u.test(text);
  return text.split(/\r?\n/).map(line=>{
    if(!/(?:小程序|\bH5\b)/iu.test(line))return line;
    if(/验收|实测|检查|验证|需要|要求|必须|应当|应(?:在|显示|支持|打开)|新增|修改|点击|进入|登录|跳转到|展示|测试|回归|埋点|按钮|弹窗|页面|配置|适配|下单|支付|核对|打开|操作/u.test(line))return line;
    const background=/^\s*(?:(?:需求|业务|项目)?背景|现状|背景说明)[：:]/u.test(line) &&
      /(?:不|无需|不会|不再)(?:直接)?跳转(?:至|到)?(?:我司|本公司|本方|我方|微信)?(?:小程序|H5)/iu.test(line);
    const definition=enumerated&&/^\s*(?:[-*•]\s*)?[^：:。；\n]{1,32}[：:]/u.test(line)&&
      /(?:订单|记录|来源|标识|产生|属于|来自|类型)/u.test(line)&&
      /(?:由用户在(?:微信)?小程序(?:进行|完成)|(?:小程序|H5)跳转(?:或者|或|模式)|来自(?:微信)?(?:小程序|H5))/iu.test(line);
    return background||definition?line.replace(/微信小程序|小程序|\bH5\b/giu,''):line;
  }).join('\n');
}
// A typed Web assertion can describe orders that originated in another
// channel. Its expected value is not a request to launch that client.
// Original source actions and structured channel assignments remain separate.
export function terminalNarrative(row,text){
  if(typeof text!=='string'||!(row?.channel==='web'||row?.role==='operations-web'||
    row?.scenario==='operations-web'))return text;
  return text.split(/([。；;！!？?\n])/u).map(line=>{
    if(!/小程序|\bH5\b/iu.test(line))return line;
    // Explicit cross-terminal operations still require review, even in an
    // assertion whose primary target is the web console.
    if(/(?:进入|登录|打开|切换到|测试|回归|检查|验证|核对|启动|访问)(?:微信|患者)?(?:小程序|H5)|(?:小程序|H5)(?:内|页面|端|上|中)?(?:需|应|必须|点击|展示|显示|登录|操作|下单|支付|提交|测试|验证|检查|回归|确认|核实|打开|选择|访问|按钮|页面|适配)/iu.test(line))return line;
    if(!/(?:从|由|经|来自|来源|类型|分类|枚举|映射|取值|标识|订单|兑换码|权益|模式|渠道|方式|字段|为[“「"])/u.test(line))return line;
    return line.replace(/微信小程序|小程序|\bH5\b/giu,'');
  }).join('');
}
function inferRequirements(requirement,dispatches){
  const need=new Set(),mobile=new Set();
  let browserExcluded=false;
  const read=(c,title='')=>{
    if(!c||c.verification==='whitebox'||c.role==='source-whitebox')return;
    // A resolved criterion often cites the whole PRD, including unrelated
    // definitions. Use the same interpretation before and after gap resolution.
    // Keep explicit actions, channel metadata and active dispatches authoritative.
    const assertion=[c.text,c.expected,c.title,c.description].filter(s=>typeof s==='string').join('。');
    const source=[terminalNarrative(c,assertion),channelText(c.sourceRange?.original),title]
      .filter(s=>typeof s==='string').join(' ');
    const noPhone=/(?:无需|不需(?:要)?|不测|不涉及|排除|不要求|不包含|跳过)\s*(?:手机|真机|App)(?:端|真机|测试)?/i.test(source);
    const kept=source.replace(browserExclusion,'');
    if(kept!==source)browserExcluded=true;
    const content=kept
      .replace(/(?:无需|不需(?:要)?|不含|不测|不涉及|排除|不要求|不包含|跳过)\s*(?:[iI][oO][sS]|iPhone|安卓|Android|苹果|手机|小程序|微信开发者工具|真机|IDE|App)(?:端|真机|测试)?/giu,'')
      .replace(/(?:Android|iPhone|iOS|安卓|苹果|小程序|真机|IDE|App)(?:端)?\s*(?:不在本次范围|暂不测试|无需验证)/giu,'');
    const explicit=Array.isArray(c.platforms)?c.platforms:[];
    const android=c.platform==='android'||explicit.includes('android')||c.channel==='android'||c.role==='app-android'||/android|安卓/i.test(content);
    const ios=c.platform==='ios'||explicit.includes('ios')||c.channel==='ios'||c.role==='app-ios'||/\biOS\b|iPhone|iPad|苹果端|苹果手机|苹果真机/i.test(content);
    if(['miniapp','mini','wechat-miniapp'].includes(c.channel)||c.role==='wechat-miniapp'||explicit.includes('miniapp')||/小程序|微信(?:开发者工具|IDE)|\b(?:Minium|miniapp|IDE)\b/i.test(content))need.add('mini');
    const portal=/(?:运营|管理|财务|商家|结算|供应商|医疗)后台|(?:结算管理|打款单确认)\s*(?:→|>|＞|\/|»|›|—|-)\s*(?:打款单确认|打款详情)/.test(content);
    if(['web','h5'].includes(c.channel)||['operations-web','patient-h5'].includes(c.role)||explicit.some(k=>['web','h5'].includes(k))||portal||/\bH5\b|浏览器|网页|PC\s*端|\bWeb\b|Web\s*端/i.test(content))need.add('web');
    if(c.channel==='app'&&!noPhone||['ios','android'].includes(c.channel)||/^(?:app-android|app-ios)$/.test(c.role)||android||ios||/真机|手机实测|移动端|(?:^|[^a-z])app(?:\b|端|内)/i.test(content)){
      if(android)mobile.add('android');
      if(ios)mobile.add('ios');
      if(!ios&&!android)mobile.add('phone');
    }
  };
  const criteria=Array.isArray(requirement?.criteria)?requirement.criteria:[];
  if(!criteria.length&&requirement){
    read(requirement,requirement.title);
    if(!requirement.intakeGaps?.length&&typeof requirement.source?.text==='string'&&!/仅白盒|只查代码/.test(requirement.source.text))
      read({text:channelText(requirement.source.text)});
  }
  else if(criteria.some(c=>c.verification!=='whitebox'&&c.role!=='source-whitebox'))read({text:requirement?.title});
  for(const channel of Array.isArray(requirement?.channels)?requirement.channels:[]){
    if(!criteria.some(c=>c.channel===channel))read({channel});
  }
  for(const c of criteria)read(c,c.channel==='app'||!c.channel?requirement?.title:'');
  // A channel can be explicit even when a sentence has no machine-readable
  // assertion yet. Include its device in the advisory, never in the verdict.
  for(const gap of Array.isArray(requirement?.intakeGaps)?requirement.intakeGaps:[]){
    const text=gap?.sourceRange?.original;
    if(typeof text==='string')for(const line of channelText(text).split(/\r?\n/)){
      if(line&&!/仅白盒|只查代码|无需实测/.test(line))read({text:line});
    }
  }
  for(const d of dispatches)if(['queued','waiting','waiting_resource','running'].includes(d.status))
    read({...d,channel:d.channel||d.scope?.channel,role:d.scenario||d.role||d.worker?.role});
  if(mobile.size>1)mobile.delete('phone');
  return {needs:[...mobile,...need].sort(),browserExcluded};
}
export function requirementsFor(requirement,dispatches=[]){
  return inferRequirements(requirement,dispatches).needs;
}

const platforms={android:'Android',ios:'iPhone',phone:'手机',mini:'微信开发者工具',web:'浏览器'};
export function readiness(needs,devices,env,config,at,taskId){
  const checks=[];
  const add=(id,level,reason)=>checks.push({id,label:platforms[id],level,reason});
  for(const id of needs||[]){
    if(['web','mini'].includes(id)){
      const tool=env?.items?.find(r=>r.id===id&&r.name===(id==='mini'?'微信开发者工具':'Codex 桌面端'));
      const ok=tool?.ready;
      add(id,ok?'ok':'warn',ok?(id==='mini'?'检测到 IDE，执行前核对登录和项目':'已检测到 Codex 桌面端，优先复用本轮连接，操作时核对原页'):
        (id==='mini'?'未找到适配版本，运行时可授权下载安装':'未检测到 Codex 桌面端，请核对桌面应用是否已安装'));
      continue;
    }
    if(!at){add(id,'checking','正在识别设备');continue;}
    const platforms=id==='phone'?['android','ios']:[id];
    const list=devices.filter(d=>platforms.includes(d.platform));
    const enabled=platforms.filter(p=>config?.enabled.includes(p));
    if(!enabled.length){add(id,'warn','检测模块已关闭，可在设置中开启');continue;}
    const physical=list.filter(d=>d.online&&!d.simulated&&enabled.includes(d.platform));
    if(!physical.length){
      const seen=list.find(d=>!d.online&&d.connected);
      add(id,'warn',seen?.hint||(list.some(d=>d.online&&d.simulated)?'只检测到模拟器，请核对本轮是否允许模拟':'未发现在线真机，请插入数据线并授权'));continue;
    }
    const available=physical.filter(d=>{
      const fixed=config?.saved?.includes(d.platform==='android'?'TEST_ANDROID_UDID':'TEST_IPHONE_UDID');
      return !fixed||d.selected;
    });
    if(!available.length){add(id,'warn','默认设备未连接，可在设备页选择其他在线真机');continue;}
    const free=available.filter(d=>!d.busy||d.taskId===taskId&&taskId);
    if(!free.length){add(id,'warn','目标真机正在忙碌，可等待释放或选择其他设备');continue;}
    const usable=free.filter(d=>!d.hint&&!d.trustNeeded&&!d.repairing&&!env?.items?.some(x=>x.id===d.platform&&!x.ready));
    const d=usable[0]||free[0];
    if(d.repairing||d.hint||d.trustNeeded){add(id,'warn',d.hint||(d.trustNeeded?'请先在手机确认信任':'正在准备连接环境'));continue;}
    if(physical.filter(x=>x.platform===d.platform).length>1&&!d.selected&&!free.find(x=>x.selected)){
      add(id,'warn','多台同平台真机在线，请指定本轮默认设备');continue;
    }
    const deps=env?.items?.filter(x=>x.id===d.platform&&!x.ready);
    if(deps?.length){add(id,'warn',deps.map(x=>x.name).join('、')+' 尚未就绪');continue;}
    add(id,'ok',d.name+(d.busy?' · 由本任务使用':' · 已连接'));
  }
  return {checks,at,waiting:checks.some(x=>x.level==='checking'),warnings:checks.filter(x=>x.level==='warn'),ok:checks.length>0&&checks.every(x=>x.level==='ok')};
}

export function reviewNeeds(plan,additional=[]){
  const {needs,browserExcluded}=inferRequirements({...plan,intakeGaps:plan?.intakeGaps||plan?.gaps},plan?.dispatches||[]);
  const suggestions=(plan?.suggestedDevices||[]).filter(id=>id!=='web'||!browserExcluded);
  const known=new Set([...additional,...suggestions,...needs]);
  if(known.has('android')||known.has('ios'))known.delete('phone');
  return ['web','android','ios','phone','mini'].filter(id=>known.has(id));
}
// After the first explicit confirmation, decisions to add another device
// come from a new route, not a phrase in the AI's Web assertion. Preserve
// untyped and legacy plans and explicit cross-channel steps for review.
export function confirmedNeeds(plan,detected){
  if(!Array.isArray(plan?.criteria)||!plan.criteria.length||
    !plan.criteria.every(c=>c?.channel==='web'))return detected;
  const routed=reviewNeeds({...plan,suggestedDevices:[]});
  return Array.from(new Set([...detected.filter(id=>id!=='mini'||routed.includes(id)),...routed]));
}

export function reviewRows(needs,devices,env,config,at,taskId,locks=[]){
  const checks=readiness(needs,devices,env,config,at,taskId).checks;
  return checks.map(row=>{
    const {id,level}=row,tool=id==='web'||id==='mini';
    const label={android:'Android 真机',ios:'iPhone 真机',phone:'移动真机',mini:'微信开发者工具',web:'Web 浏览器'}[id];
    const connected=devices.filter(d=>(d.platform===id||id==='phone'&&['ios','android'].includes(d.platform))&&d.online&&!d.simulated);
    const busy=tool?locks.some(l=>l.taskId!==taskId&&(id==='mini'?'wechat-miniapp'===l.role:['operations-web','patient-h5'].includes(l.role))):
      connected.length>0&&connected.every(d=>d.busy&&d.taskId!==taskId);
    const mood=busy?'busy':level==='checking'?'checking':level==='ok'||connected.length?'online':'offline';
    const status=busy?'忙碌':mood==='checking'?'检测中':mood==='online'?(tool?'已安装':'在线'):(tool?'未就绪':'离线');
    const reason=busy&&tool?'其他任务正在使用此工具':id==='mini'&&level!=='ok'?'确认后复检，缺少 IDE 时需单独授权下载':row.reason;
    return {...row,label,status,mood,reason,attention:busy||level!=='ok'};
  });
}

export const deviceId=(p,serial)=>p+'-'+hash(p+':'+serial.toLowerCase()).slice(0,24);
export const deviceGate=(serial,platform=process.platform,temp=tmpdir())=>{
  const name='app-regression-android-'+hash(serial).slice(0,20);
  return platform==='win32'?'\\\\.\\pipe\\'+name:join(temp,name+'.sock');
};
// Only a verified alias for the originally assigned device may be retried.
// Do not swap in an arbitrary same-model phone after a disconnect.
export function verifyAssignedPhone(items,packet){
  const platform=({'app-android':'android','app-ios':'ios'})[packet?.scope?.scenario];
  const prefix='device:'+platform+':';
  const ids=packet?.requiredResources?.filter(k=>k.startsWith(prefix))||[];
  const wait={verified:false,method:'DEVICE_CHECK'};
  if(!platform||ids.length!==1)return wait;
  const ref=ids[0].slice(prefix.length).toLowerCase();
  const matches=items.filter(d=>d.platform===platform&&!d.simulated&&
    [d.id,d.id?.split('-').at(-1),d.serial?.toLowerCase(),d.serial&&hash(d.serial).slice(0,20)].filter(Boolean).includes(ref));
  if(matches.length!==1)return matches.length?wait:{verified:false,method:'DEVICE_OFFLINE'};
  const [d]=matches;
  if(d.busy||d.gated||d.repairing||d.externalBusy)return {verified:false,method:'DEVICE_BUSY'};
  if(d.trustNeeded||d.state==='unauthorized')return {manual:true,method:'TRUST_PHONE'};
  if(!d.online||d.hint||d.needsImage)return {verified:false,method:d.online?'DEVICE_SERVICE':'DEVICE_OFFLINE'};
  const verified=platform==='android'?d.target===true&&d.sdk>=26:
    d.wda===true&&d.developer!==false&&d.image!==false&&(!d.tunnel||d.tunnel==='ready');
  return {verified,method:platform==='android'?'ADB_PACKAGE':'IOS_DEVICE'};
}
export async function readLocks(root){
  const folder=join(root,'outputs','dispatch-resources');
  const dir=await realpath(folder).catch(()=>null);
  if(!dir||!inside(root,dir))return [];
  const locks=[];
  for(const name of await readdir(dir)){
    if(!/^[a-f0-9]{64}\.json$/.test(name))continue;
    try{
      const path=join(dir,name),info=await lstat(path);
      if(!info.isFile()||info.size>32000)continue;
      const lock=JSON.parse(await readFile(path,'utf8'));
      const [,platform,id]=/^device:(android|ios):([a-z0-9._-]{1,96})$/i.exec(lock?.resourceId)||[];
      if(platform&&hash(lock.resourceId.toLowerCase())+'.json'===name)locks.push({platform,id,taskId:lock.taskId});
    }catch{/* A just-released lease can disappear mid-read. */}
  }
  return locks;
}
export function applyBusy(items,locks=[],jobs=[]){
  for(const d of items){
    d.busy=false;delete d.taskId;delete d.busyLabel;
    if(!d.online)continue;
    const aliases=[d.serial?.toLowerCase(),d.id,d.id?.split('-').at(-1),d.serial&&hash(d.serial).slice(0,20)].filter(Boolean);
    const peers=items.filter(x=>x.platform===d.platform&&x.online);
    const lease=locks.find(lock=>lock.platform===d.platform&&(aliases.includes(String(lock.id).toLowerCase())||
      (peers.length===1||d.selected)&&!peers.some(p=>p.serial?.toLowerCase()===lock.id?.toLowerCase())));
    const job=jobs.find(j=>j.device===d.id||(j.platform===d.platform&&(d.selected||peers.length===1)));
    if(lease||job||d.gated||d.repairing){
      d.busy=true;
      d.taskId=lease?.taskId||job?.taskId||'';
      d.busyLabel=d.repairing?'正在准备设备':job?.label||(lease?'测试派单占用':'Appium 会话占用');
    }
  }
  return items;
}

export class DeviceHistory{
  constructor(home,workspace){this.path=join(home,'devices-'+hash(workspace).slice(0,16)+'.json');this.records=new Map();this.loaded=false;}
  async load(){
    if(this.loaded)return;
    const stored=await readJson(this.path,[]).catch(()=>[]);
    this.records=new Map((Array.isArray(stored)?stored:[]).filter(d=>d&&/^(android|ios)-[0-9a-f]{24}$/.test(d.id)&&['android','ios'].includes(d.platform)).map(x=>[x.id,x]));
    this.loaded=true;
  }
  async persist(){
    const items=[...this.records.values()].sort((a,b)=>b.lastSeen-a.lastSeen).slice(0,64);
    this.records=new Map(items.map(i=>[i.id,i]));
    await atomic(this.path,JSON.stringify(items));
  }
  async merge(found,enabled,at=Date.now()){
    await this.load();
    const records=this.records,seen=new Set(),rows=[];let changed=false;
    for(const incoming of found){
      const id=deviceId(incoming.platform,incoming.serial);
      if(seen.has(id))continue;
      seen.add(id);
      const saved=records.get(id);
      const name=(incoming.name||saved?.name||'手机').slice(0,76);
      const meta={id,platform:incoming.platform,masked:incoming.transient?'USB':mask(incoming.serial),name,
        connection:incoming.connection,simulated:!!incoming.simulated,lastSeen:incoming.connected===false?saved?.lastSeen||at:at};
      if(!incoming.transient&&(!saved||at-saved.lastSeen>90000||saved.name!==name||saved.connection!==meta.connection)){
        records.set(id,meta);changed=true;
      }
      rows.push({...incoming,...meta,connected:incoming.connected!==false});
    }
    for(const prior of records.values())if(!seen.has(prior.id)&&enabled.includes(prior.platform)){
      rows.push({...prior,online:false,connected:false,selected:false,busy:false,label:'离线',state:'disconnected'});
    }
    if(changed)await this.persist();
    return rows.sort((a,b)=>Number(b.online)-Number(a.online)||Number(b.connected)-Number(a.connected)||b.lastSeen-a.lastSeen);
  }
  async forget(id){if(this.records.delete(id))await this.persist();}
}

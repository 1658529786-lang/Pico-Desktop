import React,{useState} from 'react';
import {ArrowRight,ArrowUpRight,Check,ChevronRight,CircleAlert,Download,Ellipsis,PlugZap,RefreshCw,Settings2,ShieldCheck,Smartphone,Trash2,Usb,Wifi,Wrench,X} from 'lucide-react';
import {api,cn,useApp,ago,fmtTime,channel,Dot,Spinner,Btn,Card,CardTitle,Note,Empty,Toggle,Modal} from './core.jsx';
import {RunTiming} from './run-timing.jsx';

// These tiny illustrations share the app's stroke widths and four accent colours.
// Each part is native vector geometry so the figures stay crisp at desktop scaling.
export function Phone({platform='android',mood='online',size=80}){
  const ios=platform==='ios',empty=mood==='waiting',busy=mood==='busy',off=mood==='offline';
  const body=off?'#a7afc0':ios?'#c0b7ff':'#71eac4';
  const ink=off?'#424756':ios?'#372e60':'#17463f';
  const screen=off?'#dadee6':ios?'#e7e4ff':'#d6faef';
  return <svg className={cn('phone-art',mood,ios&&'ios')} role="img" aria-label={empty?'等待连接的手机':(ios?'iPhone':'Android')+' 手机插图'} width={size} height={size} viewBox="0 0 112 112" fill="none" strokeLinecap="round" strokeLinejoin="round">
    <ellipse cx="56" cy="102" rx="29" ry="3.4" fill="#86899b" opacity=".18"/>
    {empty&&<g stroke="#9da9bd" strokeWidth="3">
      <path d="M51 93c2 15 35 15 39 0l3-11"/><g transform="rotate(15 94 74)"><rect x="88" y="66" width="12" height="17" rx="4" fill="#cbd4e0" stroke="#465266"/><rect x="91" y="60" width="6" height="7" rx="2" fill="#e8eefa" stroke="#465266" strokeWidth="2"/></g>
      <path d="m86 50-2-5m10 5 3-7m3 14 6-2" stroke="#73dfbf" strokeWidth="2.7"/></g>}
    <g className="phone-body"><g transform={empty?'rotate(-10 49 54) translate(-7 0)':ios?'rotate(5 56 54)':'rotate(-5 56 54)'} stroke={ink} strokeWidth="2.6">
      <rect x="30" y="11" width="53" height="85" rx={ios?14:11} fill={ink}/>
      <rect x="28" y="9" width="53" height="85" rx={ios?14:11} fill={body}/>
      <rect x="32.5" y="13.5" width="44" height="76" rx={ios?10:7} fill={screen} strokeWidth="1.8"/>
      {ios?<rect x="46" y="17" width="17" height="5" rx="2.5" fill={ink} stroke="none"/>:<circle cx="54.5" cy="18.5" r="2.2" fill={ink} stroke="none"/>}
      <path d="M27 28v9m0 5v6M83 35v11M48 85h13"/>
      <path d="m38 32 7-7m-6 12 4-4" stroke="white" strokeWidth="2.6" opacity=".9"/>
      {busy?<g><path d="M39 51h3l3-4m15 0 3 4h5" strokeWidth="3.1"/><path d="M39 66h31" opacity=".18" strokeWidth="4"/><path className="busy-stroke" d="M39 66h20" strokeWidth="4"/></g>:
      <><g className="eyes" strokeWidth="3.6">
        {off?<path d="M40 52h6m16 0h6"/>:<path d="M44 47v5m21-5v5"/>}</g>
        {empty?<ellipse cx="54.5" cy="56.5" rx="2" ry="2.5" strokeWidth="2"/>:off?<path d="M52 58h5" strokeWidth="2.4"/>:<path d="M50 55q4.5 6 9 0" strokeWidth="2.6"/>}
        {!off&&<path d="M39 57h4m23 0h4" stroke="#fa91a2" strokeWidth="3.5"/>}</>}
    </g></g>
    {!empty&&!off&&<g strokeWidth="2.5" stroke={busy?'#f5c458':body}>
      <path d={ios?'M19 19v11m-5-5h10M88 79v7m-3.5-3h7':'M89 17v11m-5-5h10M21 72v7m-3.5-3h7'}/></g>}
  </svg>;
}
const displayState=d=>d.busy||d.repairing?'busy':d.online?'online':'offline';
export function DeviceDot({device,plain=false}){
  const v=displayState(device),tone=({online:'mint',busy:'yellow',offline:'coral'})[v];
  return <span className={cn('device-status',tone,!plain&&'tag')}><Dot kind={tone} pulse={v==='busy'}/>{v==='busy'?(device.repairing?'准备中':'忙碌'):v==='online'?'在线':device.connected?device.label:'离线'}</span>;
}
export function DeviceCheck({task,compact=false}){
  const {go}=useApp();
  const check=task?.deviceCheck;
  if(!check&&!task?.deviceAnalysis)return null;
  if(!check?.checks?.length)return <div className={cn('preflight',compact&&'condensed')}>
    <div className="row"><ShieldCheck size={16}/><b>运行条件检查</b><span className="sub">未核验</span></div>
    {task?.deviceAnalysis&&<p className="sub selectable">设备复核 · {task.deviceAnalysis}</p>}
    {!compact&&<small>尚无本轮终端检查记录，按当前范围在执行时核实。</small>}</div>;
  return <div className={cn('preflight',compact&&'condensed')}>
    <div className="row"><ShieldCheck size={16} className={check.waiting?'muted':check.ok?'mint':'amber'}/><b>运行条件检查</b><span className="sub">{check.waiting?'正在识别':check.ok?'已检测到所需终端':'有提醒，可继续'}</span><span className="spacer"/>
    <button className="link" onClick={()=>go('system')}>查看设备<ChevronRight size={13}/></button></div>
    {task.deviceAnalysis&&<p className="sub selectable">设备复核 · {task.deviceAnalysis}</p>}
    {check.checks.map(r=><div className="check-line" key={r.id}><Dot kind={r.level==='ok'?'mint':r.level==='warn'?'yellow':'dim'}/><span>{r.label}</span><span>{r.reason}</span></div>)}
    {!compact&&<small>此检查仅作提醒。目标构建、登录及业务权限按执行时的实际情况核对。</small>}
  </div>;
}
export function Devices(){
  const {state:s,act,go,open}=useApp();
  const ready=s.devices.filter(d=>d.online&&!d.busy),busy=s.devices.filter(d=>displayState(d)==='busy'),off=s.devices.filter(d=>displayState(d)==='offline');
  const enabled=['ios','android'].filter(k=>s.config.enabled.includes(k));
  const present=s.devices.filter(d=>d.connected);
  return <>
    <div className="device-summary"><div className="row"><Dot kind="mint"/>在线空闲 <b>{ready.length}</b></div><div className="row"><Dot kind="yellow"/>忙碌 <b>{busy.length}</b></div><div className="row"><Dot kind="coral"/>离线或待授权 <b>{off.length}</b></div><span className="spacer"/><small>自动识别 USB 设备</small></div>
    {s.deviceIssues.map(v=><Note key={v.platform} kind="amber">{v.text}</Note>)}
    {s.repaired?.length>0&&<Note kind="mint">已从内置副本自动恢复 {s.repaired.join('、')}。</Note>}
    {!present.length&&<Card className="devices-empty">
      <Phone mood="waiting" size={122}/><h2>{!enabled.length?'设备检测已关闭':s.deviceTime?'等待连接手机':'正在查找设备…'}</h2>
      <p>{!enabled.length?'请先在设置中开启所需的设备模块。':'用数据线连接并解锁手机，Pico 会自动识别并准备连接工具。'}</p>
      <div className="row"><Btn small icon={Settings2} onClick={()=>go('settings',{tab:enabled.length?'check':'android'})}>{!enabled.length?'打开设置':'检查环境'}</Btn>
      <button className="link accent" onClick={()=>open('device-help')}>连接遇到问题 <ArrowRight size={13}/></button></div>
    </Card>}
    {s.devices.length>0&&<div className="device-cards">{s.devices.map(d=><button className="phone-card" key={d.id} onClick={()=>open('device',{id:d.id})}>
        <div className="row"><DeviceDot device={d}/><span className="spacer"/>{d.selected&&<span className="tag">默认</span>}
          <span className="sub row">{d.connection==='无线调试'?<Wifi size={14}/>:<Usb size={14}/>}{d.connection}</span></div>
        <div className="row"><Phone key={displayState(d)} platform={d.platform} size={84} mood={displayState(d)}/>
        <div className="grow"><h3 className="ellipsis" title={d.name}>{d.name}</h3>
        <div className="sub ellipsis">{d.usbOnly?'USB · 待授权':d.harmony?'HarmonyOS '+d.harmony:(d.platform==='android'?'Android ':'iOS ')+(d.version||'')} · {d.simulated?'模拟器':'真机'}</div>
        <small className="mono">{d.masked}</small></div></div>
        <div className="phone-foot"><span className="ellipsis">{d.busyLabel||d.hint||(d.online?'可查看设备详情':'上次连接 '+ago(d.lastSeen))}</span><ChevronRight size={14}/></div>
      </button>)}</div>}
    {!present.length?<div className="two connect-cards">
      {[['android','Android','开启 USB 调试，在手机上允许电脑连接。','内置 ADB 和 Appium'],['ios','iPhone','解锁并信任电脑。原生操作需团队签名的 WDA。','内置 go-ios 和 Web Inspector']].map(([id,name,help,tag])=>
        <Card key={id}><Phone platform={id} size={66}/><div className="grow"><h3>{name}</h3><p>{help}</p>
        <button className="link" onClick={()=>open('device-help',{platform:id})}>{enabled.includes(id)?tag:'打开设备配置'}<ChevronRight size={13}/></button></div></Card>)}
    </div>:<div className="row footnote"><span>忙碌状态来自项目资源占用和本地执行记录。</span><div className="spacer"/><button className="link" onClick={()=>open('device-help')}>连接帮助 <ArrowUpRight size={13}/></button></div>}
  </>;
}
export function DeviceView({id}){
  const {state:s,act,go,open,notify,dismiss,job}=useApp();
  const [busy,wait]=useState(false);
  const d=s.devices.find(x=>x.id===id);
  if(!d)return <Modal title="设备详情"><p>连接已变化。返回设备页查看当前状态。</p></Modal>;
  const choose=async()=>{
    wait(true);
    try{if(await act('device.use',{id})){notify(d.selected?'已取消默认设备':'已设为默认设备');dismiss();}}finally{wait(false);}
  };
  const ios=d.platform==='ios';
  const install=async()=>{const key=await act('device.wda',{id});if(key)open('job',{id:key});};
  const tunnel=async()=>{
    wait(true);
    try{const key=await act('device.tunnel',{id});if(key)open('job',{id:key});}finally{wait(false);}
  };
  return <Modal title="设备详情" width={560} footer={<>
    {!d.connected?<Btn ghost icon={Trash2} onClick={async()=>{if(await act('device.forget',{id}))dismiss();}}>移除离线记录</Btn>:<Btn ghost icon={Wrench} onClick={()=>open('device-help',{platform:d.platform})}>连接帮助</Btn>}
    <span className="spacer"/>
    {d.online&&<Btn onClick={choose} busy={busy} disabled={d.busy}>{d.selected?'取消默认':'设为默认'}</Btn>}
    {ios&&d.online?<Btn icon={Download} disabled={d.busy} onClick={install}>{d.wda?'更新 WDA':'安装 WDA'}</Btn>:
      d.online?<Btn primary icon={PlugZap} disabled={d.busy} onClick={()=>job({type:'checkAndroid',device:id})}>验证连接</Btn>:
        <Btn icon={RefreshCw} onClick={()=>act('device.refresh')}>重新识别</Btn>}</>}>
    <div className="row"><Phone platform={d.platform} size={104} mood={displayState(d)}/><div className="grow"><h2>{d.name}</h2><p>{d.usbOnly?'文件传输 · 等待调试授权':<>{d.harmony?'HarmonyOS '+d.harmony+' · ':''}{ios?'iOS':'Android'} {d.version} · {d.connection} · {d.masked}</>}</p></div><DeviceDot device={d}/></div>
    {d.busyLabel&&<Note kind="amber">{d.busyLabel} {s.tasks.find(t=>t.id===d.taskId)?.title||''}</Note>}
    {d.hint&&<Note kind="amber">{d.hint}</Note>}
    {ios&&d.serviceStopped&&<div className="row"><Btn small icon={Wrench} busy={s.driver?.state==='busy'} onClick={()=>act('device.apple')}>启动 Apple 移动设备服务</Btn></div>}
    {ios&&d.driverMissing&&<div className="row"><Btn icon={Download} small busy={s.driver?.state==='busy'} onClick={()=>act('site',{id:'apple'})}>Microsoft Store 安装 Apple 设备</Btn>
      {d.driverMissing&&(!s.driver?.state||s.driver.state==='error')&&<Btn small onClick={()=>act('device.apple')}>{s.driver?.state==='error'?'重试自动安装':'尝试自动安装'}</Btn>}</div>}
    {ios&&d.online&&<div className="device-specs">
      <div><span>目标 App</span><b>{d.target==null?'待核对':d.target?'已发现':'未发现'}</b></div>
      <div><span>WDA</span><b>{d.wda==null?'待核对':d.wda?'已安装':'未发现'}</b></div>
      <div><span>开发者模式</span><b>{d.developer==null?'待核对':d.developer?'已开启':'未开启'}</b></div>
      <div><span>开发者镜像</span><b>{d.image==null?'待核对':d.image?'已挂载':d.repairing&&d.needsImage?'准备中':'待准备'}</b></div>
    </div>}
    {ios&&d.online&&d.wda===false&&<div className="wda-guide">
      <b>还没有 WDA 安装包？</b>
      <p>请团队将这台手机加入 WDA 开发描述文件并重新签名。选择签好的 WDA .ipa，业务 App 的自定义基座另行安装。</p>
      <div className="row wrap"><Btn small onClick={async()=>{if(await act('device.wdaRequest',{id}))notify('签名要求已复制，请只发给团队签名人员');}}>复制签名要求和 UDID</Btn>
      <button className="link" onClick={()=>act('site',{id:'wda'})}>签名说明 <ArrowUpRight size={13}/></button></div>
    </div>}
    {ios&&d.online&&d.needsImage&&!d.repairing&&<div className="row"><Btn primary small icon={Download} disabled={d.busy}
      onClick={async()=>{const key=await act('device.image',{id});if(key)open('job',{id:key});}}>准备开发者镜像</Btn></div>}
    {ios&&d.online&&d.tunnel&&<div className="check-line"><span>原生控制</span><b>{d.tunnelLabel}</b>
      <span className="spacer"/>
      {['ready','onDemand'].includes(d.tunnel)?<Btn primary small icon={PlugZap} disabled={d.busy} onClick={()=>job({type:'checkIos',device:id})}>验证连接</Btn>:
        d.tunnel==='approval'?<Btn small primary icon={ShieldCheck} busy={busy} disabled={d.busy} onClick={tunnel}>启动设备隧道</Btn>:
        <Btn small icon={RefreshCw} disabled={d.tunnel==='opening'} onClick={()=>act('device.refresh')}>重新检测</Btn>}</div>}
    {!ios&&d.online&&<div className="check-line"><span>目标 App</span><b>{d.target==null?'待核对':d.target?'已发现':'未发现'}</b><span>Android API</span><b>{d.sdk||'待核对'}</b></div>}
    {!ios&&d.online&&/^(?:M2012K11AC|Xiaomi|Redmi|POCO)/i.test(d.name)&&<p>小米和 Redmi 使用 UiAutomator2，无需 WDA。若安装被拒，请在专用测试机的开发者选项中检查「USB 安装」。</p>}
    <p>{d.connected?(ios?'首次启动 WDA 需联网验证。遇到「无法验证 App」请检查 Wi-Fi 代理，换无代理的网络后重试。':'首次验证会依次检查三个 Appium 组件，手机可能弹出多次安装提示。已就绪的组件会保留并复用。'):'最后识别于 '+fmtTime(d.lastSeen,true)+'。重新连接后会自动更新。'}</p>
  </Modal>;
}
export function DeviceHelp({platform}){
  const {go,act,state,open}=useApp();
  const mac=state.platform==='darwin';
  const install=async()=>{const id=await act('device.androidTools');if(id)open('job',{id});};
  return <Modal title="连接手机" width={610} icon={Usb}>
    {[['android','Android',mac?'连接可传输数据的 USB 线，在手机上开启并确认 USB 调试。优先使用本机 SDK，也可在这里准备独立工具。':'通过支持传输数据的 USB 线连接，在开发者选项里开启 USB 调试。首次接入请在手机上确认授权。请确认已安装 Android 平台工具。使用 Windows 时可通过系统更新或手机厂商安装 USB 驱动。'],
      ['ios','iPhone',mac?'连接后解锁设备并选择“信任”。Pico 已内置 go-ios 和 Appium。网页测试需开启 Web 检查器，原生控制还需 Xcode、开发者模式和团队签名的 WDA。':'请先解锁设备并选择“信任”。缺驱动时会尝试从微软商店安装。WebView 测试需开启 Web 检查器。原生控制需开发者模式和团队签名的 WDA。若提示待授权，请在手机详情启动设备隧道。']].filter(([k])=>!platform||platform===k).map(([id,name,desc])=>
      <div className="connection-row" key={id}><Phone platform={id} size={82}/><div className="grow"><b>{name}</b><p>{desc}</p>
        <div className="row wrap"><button className="link accent" onClick={()=>act('site',{id:mac&&id==='android'?'androidMac':id})}>查看指引 <ArrowUpRight size={13}/></button>
        {mac&&id==='android'&&state.config.enabled.includes('android')&&!state.env?.items?.some(x=>x.name==='Android · ADB'&&x.ready)&&<>
          <button className="link" onClick={()=>act('site',{id:'sdkTerms'})}>SDK 许可条款 <ArrowUpRight size={13}/></button>
          <Btn small icon={Download} onClick={install}>准备 Android 工具</Btn></>}
        {id==='ios'&&!mac&&<button className="link" onClick={()=>act('site',{id:'apple'})}>获取 Apple 设备<ArrowUpRight size={13}/></button>}
        <button className="link" onClick={()=>go('settings',{tab:id})}>高级设置<ChevronRight size={13}/></button></div></div></div>)}
    <Note>连接后可在设备卡片中选择默认手机。测试应用内的定位等原生权限由 Codex 处理。首次配对、手机解锁和 USB 调试确认需本人操作，完成后 Pico 会再次识别。</Note>
  </Modal>;
}

function ToolArt({ide,offline}){
  const ink=offline?'#50596a':ide?'#135e49':'#264367';
  const body=offline?'#b8c1d1':ide?'#80e6be':'#8bbcff';
  const light=offline?'#e6e9ef':ide?'#e2fff4':'#edf5ff';
  return <svg width="68" height="68" viewBox="0 0 112 112" className="screen-art" role="img" aria-label={ide?'开发者工具插图':'浏览器插图'} fill="none" stroke={ink} strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.7">
    <ellipse cx="56" cy="98" rx="38" ry="4" fill="#86899b" stroke="none" opacity=".18"/>
    <g transform={ide?'rotate(4 55 57)':'rotate(-4 55 57)'}>
      <path d="M48 70h16l2 17 9 3v3H37v-3l9-3z" fill={body}/>
      <rect x="10" y="20" width="92" height="60" rx="9" fill={ink}/>
      <rect x="9" y="17" width="92" height="60" rx="9" fill={body}/>
      <rect x="15" y="23" width="80" height="48" rx="5" fill={light} strokeWidth="2"/>
      <path d="M16 34h78" strokeWidth="1.8"/>
      {[22,28,34].map(x=><circle cx={x} cy="28.5" r="1.6" fill={ink} stroke="none" key={x}/>)}
      {ide?<><path d="M26 44h12m-8 7h17m-17 7h9M62 41l-8 21" opacity=".6"/><rect x="66" y="38" width="23" height="30" rx="5" fill={body} strokeWidth="1.8"/>
        <path d="M77 46c-5-4-7 3 0 5v4c0 8 9 2 5-2" strokeWidth="2.4"/></>:<>
        <rect x="22" y="40" width="24" height="24" rx="6" fill={body} strokeWidth="1.8"/>
        <path d="M27 57l5-6 4 3 3-5 4 7" strokeWidth="2"/><path d="M54 44h33M54 52h25M54 60h16" opacity=".65"/></>}
    </g>
  </svg>;
}
const choices=[['web','Web 浏览器'],['android','Android 真机'],['ios','iPhone 真机'],['phone','真机（不限系统）'],['mini','微信开发者工具']];
function InstallWechat({job,visible}){
  const {act,state}=useApp(),{token,version,size,path}=job.review;
  const title=state.tasks.find(t=>t.id===job.taskId)?.title;
  const [pending,setPending]=useState(false);
  const answer=async approved=>{
    if(pending)return;
    setPending(true);
    try{await act('job.confirmInstall',{id:job.id,token,approved});}finally{setPending(false);}
  };
  if(!visible)return null;
  return <Modal title="安装微信开发者工具？" icon={Download} subtitle={title?title.slice(0,60)+' · 小程序测试':'本次小程序测试缺少适配的 IDE'} width={510}
    close={()=>answer(false)} footer={<><Btn ghost disabled={pending} onClick={()=>answer(false)}>暂不安装</Btn><span className="spacer"/>
    <Btn primary icon={Download} disabled={pending} onClick={()=>answer(true)}>下载并安装</Btn></>}>
    <div className="wechat-install"><ToolArt ide/><div><b>微信开发者工具</b><p className="sub">{state.platform==='darwin'?'macOS '+(state.architecture==='arm64'?'Apple 芯片':'Intel'):'Windows x64'} · {version} · 约 {Math.round(size/1048576)} MB</p></div></div>
    <p>{state.platform==='darwin'?'从腾讯下载对应芯片的磁盘映像。校验安装包和应用签名后，安装在 Pico 数据目录中，保留已有版本。':'从腾讯下载 IDE，并从 7-Zip 官方源获取解包工具。Pico 会校验文件和腾讯签名，保留电脑上的其他版本。'}</p>
    <div className="wechat-path"><span className="sub">安装位置</span><span>{path}</span></div>
    <Note>装好后自动检查本机环境。首次使用可能需要微信扫码。暂不安装时，小程序测试会保留为待办，其他测试可继续。</Note>
  </Modal>;
}
export function DeviceReview({job,visible=true}){
  return job.review.kind==='wechat'?<InstallWechat job={job} visible={visible}/>:<DeviceSelection visible={visible} key={job.review.token} job={job}/>;
}
const deploymentLabels={deployed:'已确认部署',merged:'已合并待部署',unmerged:'确认未合并',unknown:'无法核实'};
function ScopeSummary({subject,environment,deployments}){
  const [showVersions,setVersions]=useState(false);
  const env=({qa:'QA 测试',stage:'预发',product:'生产'})[environment]||'待核对';
  return <section className="review-scope" aria-label="本轮开测范围">
    <div className="review-scope-title">
      <span>主体 <b>{subject||'待核对'}</b></span>
      <span>环境 <b>{env}</b></span>
      {!!deployments.length&&<button type="button" aria-expanded={showVersions} onClick={()=>setVersions(!showVersions)}>
        {showVersions?'收起版本详情':'查看版本详情'}</button>}
    </div>
    <div className="review-deployments" aria-live="polite">
      {['前端','后端'].map(side=>{
        const group=deployments.filter(row=>row?.side===side);
        return <div key={side}><strong>{side}部署</strong>
          {!group.length?<p className="sub">尚未识别到对应的站点或服务</p>:group.map((row,i)=>{
            const name=row.name||channel(row.channel)||side;
            const status=Object.hasOwn(deploymentLabels,row.status)?row.status:'unknown';
            const label=row.label||deploymentLabels[status];
            return <div className="review-deploy" key={i}>
              <div className="row wrap"><span className="ellipsis grow" title={name}>{name}</span>
                <b className={status==='deployed'?'mint':status==='unknown'?'sub':'amber'}>{label}</b></div>
              {showVersions&&row.detail&&<small className="selectable">{row.detail}</small>}
            </div>;
          })}
        </div>;
      })}
    </div>
  </section>;
}

function DeviceSelection({job,visible}){
  const {state:s,act}=useApp();
  const {items,token,subject,environment,extra,analyzing,analysis,suggested,error}=job.review;
  const [editing,edit]=useState(false),[picked,pick]=useState(job.review.needs),[note,write]=useState('');
  const [allowOrders,allow]=useState(false);
  const [reconnect,setReconnect]=useState(false);
  const connectDesktop=job.review.web===true&&(job.review.linkRequired===true||reconnect);
  const canCreate=job.review.qaOrders===true&&environment==='qa';
  const deployments=job.deployments??job.review.deployments??[];
  const choose=id=>{
    const next=picked.includes(id)?picked.filter(p=>p!==id):
      [...picked.filter(p=>id==='phone'?!['android','ios'].includes(p):!['android','ios'].includes(id)||p!=='phone'),id];
    pick(next);
  };
  const changed=picked.some(x=>!job.review.needs.includes(x))||picked.length!==job.review.needs.length||!!note.trim();
  const task=s.tasks.find(t=>t.id===job.taskId),warnings=items.filter(r=>r.attention);
  const [pending,wait]=useState('');
  const [refreshing,setRefreshing]=useState(false);
  const send=async approved=>{
    if(analyzing){if(approved===false)await act('task.pause',{id:job.taskId,jobId:job.id});return;}
    if(pending)return;
    if(approved==='edit'){
      wait('edit');
      try{await act('job.reviseDevices',{id:job.id,token,needs:picked,note});}finally{wait('');}
      return;
    }
    if(approved==='refresh'){
      if(refreshing)return;
      setRefreshing(true);
      try{await act('job.refreshDevices',{id:job.id,token});}finally{setRefreshing(false);}
      return;
    }
    wait(approved?'yes':'no');
    try{
      await act('job.confirmDevices',{id:job.id,token,approved,approvedQaOrders:approved===true&&canCreate&&allowOrders,
        connectDesktop:approved===true&&connectDesktop});
    }
    finally{wait('');}
  };
  if(!visible)return null;
  const subtitle=task?.title&&task.title!==task.id?task.title.slice(0,56):'请核对本次测试范围';
  const title=analyzing?'重新分析需求':editing?'调整测试设备':job.review.change?'确认范围变更':extra?'确认新增测试设备':'确认开测范围';
  return <Modal title={title} icon={editing?Settings2:ShieldCheck} subtitle={subtitle} width={690}
    closeOnBackdrop={false} closeLabel={editing&&!analyzing?'返回':analyzing?'暂停任务':'稍后再测并暂停任务'}
    close={()=>editing&&!analyzing?edit(false):send(false)}
    footer={analyzing?<Btn ghost onClick={()=>send(false)}>暂停任务</Btn>:editing?
      <><Btn ghost onClick={()=>edit(false)} disabled={!!pending}>返回</Btn><span className="spacer"/>
        <Btn primary icon={RefreshCw} busy={pending==='edit'} disabled={!!pending||!changed&&!error} onClick={()=>send('edit')}>重新分析</Btn></>:
      <><Btn disabled={!!pending} ghost busy={pending==='no'} onClick={()=>send(false)}>稍后再测</Btn><div className="spacer"/>
        <Btn disabled={!!pending} primary icon={ArrowRight} busy={pending==='yes'} onClick={()=>send(true)}>{connectDesktop?'接入 Codex 并开测':'确认并开始'}</Btn></>}>
    <ScopeSummary subject={subject||task?.subject} environment={environment} deployments={deployments}/>
    <RunTiming timing={job.timing} live/>
    {analyzing?<><div className="row"><Spinner/>Codex 正在对照原始 PRD 和你的调整，复核任务拆解…</div>
      <Note>复核完成后会显示调整后的范围。当前没有启动测试。</Note></>:editing?<>{/* Keep scope visible while editing. */}
    <div><b>选择本次需要的终端</b><p className="sub">可同时添加或移除多项。选中真机系统后，会替换「不限系统」。</p></div>
    <div className="device-choices">{choices.map(([id,label])=><button key={id} type="button" aria-pressed={picked.includes(id)} aria-label={label} onClick={()=>choose(id)} disabled={!!pending}>
      {['web','mini'].includes(id)?<ToolArt ide={id==='mini'}/>:<Phone platform={id} size={41}/>}
      <span>{label}</span><i>{picked.includes(id)&&<Check size={13}/>}</i>
    </button>)}</div>
    <label className="device-correction"><b>补充说明 <small className="sub">选填</small></b>
      <textarea rows={3} maxLength={1000} disabled={!!pending} placeholder="例如，微信内打开的是 H5 页面，还要用 iPhone 验证返回流程。" aria-label="设备调整说明" value={note} onChange={e=>write(e.target.value)}/></label>
    <p className="sub">Codex 会结合你的选择重新核对原始 PRD。请勿填写密码或验证码。</p>
    </>:<>
    {canCreate?<fieldset className="review-orders" disabled={!!pending}>
      <legend>本轮 QA 测试订单</legend>
      <div>
        <label><input type="radio" name="qaOrders" checked={!allowOrders} onChange={()=>allow(false)}/>仅用存量订单</label>
        <label><input type="radio" name="qaOrders" checked={allowOrders} onChange={()=>allow(true)}/>可按需创建 QA 测试订单</label>
      </div>
      <p>{allowOrders?'优先复用已有测试数据。确实不足时，仅用测试账号和模拟通道创建必要订单。禁止真实支付、打款和发货。':'只核对已有样本，不创建订单。样本不足时保留待验项。'}
        {allowOrders&&deployments.some(d=>d.status!=='deployed')&&'部署待核实的用例先只读核对，尚未部署的用例暂挂。'}</p>
    </fieldset>:<div className="sub">本轮仅用已有数据，不创建订单。</div>}
    {job.review.change&&<Note>{job.review.change}</Note>}
    {analysis&&<div className="review-analysis selectable"><b>Codex 已重新分析</b><p>{analysis}</p>
      {!!suggested?.length&&<p>还建议核对{choices.filter(([id])=>suggested.includes(id)).map(([,label])=>label).join('、')}，可在「调整设备」中补选。</p>}</div>}
    {error&&<Note kind="amber">{error}</Note>}
    <div className="row device-summary"><b>本次需要 {items.length} 类终端</b><span className="spacer"/>
      <Btn ghost small icon={Settings2} disabled={!!pending} onClick={()=>edit(true)}>调整设备</Btn>
      <Btn ghost small icon={RefreshCw} busy={refreshing} title="刷新所选终端和部署状态，可同时确认开测" disabled={!!pending} onClick={()=>send('refresh')}>刷新状态</Btn></div>
    <div className={cn('review-devices',items.length>1&&'multiple')} aria-live="polite">
      {items.map(r=><div className={cn('review-device',r.mood)} key={r.id}>
        {['web','mini'].includes(r.id)?<ToolArt ide={r.id==='mini'} offline={r.mood==='offline'}/>:<Phone platform={r.id} size={66} mood={r.mood==='checking'?'waiting':r.mood}/>}
        <div className="grow"><div className="row wrap"><b className="grow">{r.label}</b>
          <span className="review-status"><Dot kind={r.mood==='online'?'mint':r.mood==='busy'?'yellow':r.mood==='checking'?'muted':'coral'}/>{r.status}</span>
        </div><p>{r.reason}</p></div>
      </div>)}
    </div>
    {job.review.web&&<div className="review-connection">
      <div>网页测试沿用桌面端已登录的 Chrome 或 Edge。{connectDesktop?'本次将打开 Codex 接单会话，后续自动复用。':'无需另开浏览器。'}</div>
      {!job.review.linkRequired&&<label><input type="checkbox" checked={reconnect} onChange={e=>setReconnect(e.target.checked)} disabled={!!pending}/>本次重新打开 Codex 接单会话</label>}
    </div>}
    {!items.length?<Note>当前需求未识别出专用终端。可以继续分析，后续发现新设备需求时会再提示。</Note>:
      warnings.length?<Note kind="amber">有 {warnings.length} 类终端需要留意，仍可继续。Pico 会先执行具备条件的任务，记录受阻原因。</Note>:
      <div className="row sub"><Check size={15} className="mint"/>终端已就绪。确认后，Pico 将在 Codex 对应需求分组中派发任务。</div>}
    </>}
  </Modal>;
}

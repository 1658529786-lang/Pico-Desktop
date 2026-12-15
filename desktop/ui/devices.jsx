import React,{useState} from 'react';
import {ArrowRight,ArrowUpRight,Check,ChevronRight,CircleAlert,Download,Ellipsis,PlugZap,RefreshCw,Settings2,ShieldCheck,Smartphone,Trash2,Usb,Wifi,Wrench,X} from 'lucide-react';
import {api,cn,useApp,ago,fmtTime,Dot,Spinner,Btn,Card,CardTitle,Note,Empty,Toggle,Modal} from './core.jsx';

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
  if(!check?.checks.length)return null;
  return <div className={cn('preflight',compact&&'condensed')}>
    <div className="row"><ShieldCheck size={16} className={check.waiting?'muted':check.ok?'mint':'amber'}/><b>运行条件检查</b><span className="sub">{check.waiting?'正在识别':check.ok?'已检测到所需终端':'有提醒，可继续'}</span><span className="spacer"/>
    <button className="link" onClick={()=>go('system')}>查看设备<ChevronRight size={13}/></button></div>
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
  const {go,act}=useApp();
  return <Modal title="连接手机" width={610} icon={Usb}>
    {[['android','Android','通过支持传输数据的 USB 线连接，在开发者选项里开启 USB 调试。首次接入请在手机上确认授权。Pico 自动启动 ADB，若 Windows 仍无法识别，请通过 Windows 更新或手机厂商安装 USB 驱动。'],
      ['ios','iPhone','请先解锁设备并选择“信任”。缺驱动时会尝试从微软商店安装。WebView 测试需开启 Web 检查器。原生控制需开发者模式和团队签名的 WDA。若提示待授权，请在手机详情启动设备隧道。']].filter(([k])=>!platform||platform===k).map(([id,name,desc])=>
      <div className="connection-row" key={id}><Phone platform={id} size={82}/><div className="grow"><b>{name}</b><p>{desc}</p>
        <div className="row wrap"><button className="link accent" onClick={()=>act('site',{id})}>查看指引 <ArrowUpRight size={13}/></button>
        {id==='ios'&&<button className="link" onClick={()=>act('site',{id:'apple'})}>获取 Apple 设备<ArrowUpRight size={13}/></button>}
        <button className="link" onClick={()=>go('settings',{tab:id})}>高级设置<ChevronRight size={13}/></button></div></div></div>)}
    <Note>连接后可在设备卡片中选择默认手机。系统授权和手机信任需要本人操作，完成后 Pico 会再次识别。</Note>
  </Modal>;
}

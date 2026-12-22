import React,{useState} from 'react';
import {CheckCircle2,CloudDownload,FileText,Pause,Play,RefreshCw,RotateCw,ShieldCheck,PackageCheck} from 'lucide-react';
import {AppLogo,Bar,Btn,Note,Select,Tabs,Toggle,fmtTime,useApp} from './core.jsx';

const units=['B','KB','MB','GB'];
const formatSize=n=>{
  const unit=n>0?Math.min(3,Math.floor(Math.log(n)/Math.log(1024))):0;
  return (n/1024**unit).toLocaleString('zh-CN',{maximumFractionDigits:1})+' '+units[unit];
};
function ReleaseNotes({releases}){
  const [selected,select]=useState(releases[0].version);
  const {version,items}=releases.find(r=>r.version===selected)||releases[0];
  const options=releases.map(r=>[r.version,r.version]);
  return <section className="release-notes" aria-label="更新内容">
    <div className="row">
      <FileText size={17}/><h3>更新内容</h3><div className="spacer"/>
      {options.length===1?<span className="sub">{version}</span>:
        options.length<=3&&options.every(([v])=>v.length<=9)?
        <Tabs aria="查看版本" options={options} value={version} onChange={select}/>:
        <Select aria-label="查看版本" options={options} value={version} onChange={select}/>}
    </div>
    <div className="release-copy selectable" aria-live="polite" aria-atomic="true">
      {items.length===1?<p>{items[0]}</p>:
        <ul>{items.map((item,i)=><li key={i}>{item}</li>)}</ul>}
    </div>
  </section>;
}
export function SoftwareUpdates({dirty}){
  const {state,act,go}=useApp();
  const u=state.updates;
  const [local,wait]=useState('');
  const mac=state.platform==='darwin';
  const ready=u.state==='ready',paused=u.state==='paused',sizing=u.state==='sizing';
  const loading=u.state==='downloading'||sizing,locked=u.busy||!!local;
  const labels={
    idle:'可以检查新版本',checking:'正在检查新版本…',current:'已是最新版本',
    sizing:u.count?'正在比对本机文件':'正在获取文件索引',downloading:'正在下载 Pico '+u.available,
    paused:'下载已暂停',verifying:'正在校验更新…',ready:u.preparing||'Pico '+u.available+' 已就绪',
    retry:'Pico '+u.available+' 需要重新检查',error:u.received?'下载已中断':'更新未完成'
  };
  const launch=async(name,data)=>{
    wait(name);
    try{return await act('updates.'+name,data);}finally{wait('');}
  };
  const percent=sizing?(u.count?Math.floor(u.scanned/u.count*100):0):u.size?Math.min(100,Math.floor(u.received/u.size*100)):0;
  const blocked=dirty?'请先保存偏好设置。':u.blocker;
  const resume=paused||u.state==='error'&&u.received>0;
  const known=u.reused!=null&&u.fullSize>0&&u.size>0;
  return <div className="software-updates">
    <div className="release-summary">
      <div className="row">
        <AppLogo size={44}/>
        <div className="grow">
          <strong role="status">{labels[u.state]}</strong>
          <p>当前版本 {u.version} <span>·</span> {mac?'macOS '+(state.architecture==='arm64'?'Apple 芯片':'Intel'):'Windows x64'}</p>
        </div>
        {loading?<Btn small icon={Pause} busy={local==='pause'} onClick={()=>launch('pause')}>暂停</Btn>:
          ready?<Btn primary icon={RotateCw} busy={!!u.preparing||local==='install'} disabled={locked||!!blocked} onClick={()=>launch('install')}>重启更新</Btn>:
          <Btn icon={resume?Play:RefreshCw} busy={['checking','verifying'].includes(u.state)} disabled={locked} onClick={()=>act('updates.check')}>{resume?'继续下载':u.state==='retry'?'重新检查':'检查更新'}</Btn>}
      </div>
      {(loading||paused||u.state==='verifying'||resume)&&<div className="download-range" role="progressbar" aria-label={sizing?'文件比对':'下载进度'} aria-valuenow={percent} aria-valuemin="0" aria-valuemax="100">
        <Bar value={percent} size={5} color={loading||u.state==='verifying'?'mint':'amber'} indeterminate={u.state==='verifying'||sizing&&!u.count}/>
        <div className="row sub"><span>{sizing?(u.count?u.scanned.toLocaleString()+' / '+u.count.toLocaleString()+' 个文件':'正在读取索引'):formatSize(u.received)+' / '+formatSize(u.size)}</span><div className="spacer"/>{(!sizing||!!u.count)&&percent+'%'}</div></div>}
      {mac&&u.reusedBytes>0&&<div className="release-stamp"><span className="row"><PackageCheck size={14}/>复用本机安装包 {formatSize(u.reusedBytes)}</span></div>}
      {known&&<div className="release-stamp"><span className="row"><PackageCheck size={14}/>变更 {u.changed} 个文件 · 复用 {u.reused.toLocaleString()} 个文件</span>
        <span className="spacer"/><span>增量 {formatSize(u.size)}{u.size<u.fullSize?' · 节省 '+formatSize(u.fullSize-u.size):''}</span></div>}
      <div className="release-stamp">
        {ready?<span className="row mint"><ShieldCheck size={14}/>签名与更新内容校验通过</span>:
         u.state==='current'?<span className="row mint"><CheckCircle2 size={14}/>检查完成</span>:
         <span className="row"><CloudDownload size={14}/>{mac?'Mac 版 · 签名更新':'正式版 · 增量更新'}</span>}
        <span className="spacer"/>{ready?<button className="link" disabled={locked} onClick={()=>act('updates.check')}>重新检查</button>:u.lastChecked>0&&<span>上次检查 {fmtTime(u.lastChecked,true)}</span>}
      </div>
    </div>
    {u.error&&<Note kind="amber">{u.error}</Note>}
    {u.notice&&<Note kind={u.notice.startsWith('已更新')?'mint':'amber'}>{u.notice}</Note>}
    {ready&&u.preparing&&<Bar indeterminate/>}
    {ready&&!u.preparing&&(blocked||u.prepareError)&&<Note kind="amber">{blocked||u.prepareError}</Note>}
    {ready&&!blocked&&!u.preparing&&(u.pauseCount||u.stopCount?<div className="row update-plan">
      <Pause size={16}/><div className="grow"><strong>确认后将{[u.pauseCount&&'暂停 '+u.pauseCount+' 个提测',u.stopCount&&'关闭 '+u.stopCount+' 个本地服务'].filter(Boolean).join('、')}</strong>
        <p>{u.pauseCount?'当前派单结束后再更新。重启后可在任务中心继续提测。':'重启后可在「设备与进程」重新启动服务。'}</p></div>
      <button className="link" onClick={()=>go('tasks')}>查看任务</button>
    </div>:<p>重启前会断开本机 HUD 连接。设置、附件和报告会保留。</p>)}
    {u.releases?.length>0&&<ReleaseNotes key={u.releases[0].version} releases={u.releases}/>}
    <div className="update-options">
      <div className="setting-row">
        <CloudDownload size={18}/><div className="grow"><strong>自动检查并下载</strong>
          <p>{u.auto?'启动时和运行期间每小时检查。发现新版时发送一次系统通知，确认后再重启。':'点击检查更新时会自动下载可用版本。'}</p></div>
        <Toggle value={u.auto} title="自动检查并下载" disabled={locked} onChange={auto=>launch('configure',{auto})}/>
      </div>
    </div>
    <div className="helper"><ShieldCheck size={15}/>{mac?'更新清单按芯片架构分别校验。安装前由 macOS 核对应用签名，工作区、设置和报告均保留。':'通过 GitHub 公开发布，无需登录。团队用例与知识库单独从私有 GitLab 同步。'}</div>
  </div>;
}

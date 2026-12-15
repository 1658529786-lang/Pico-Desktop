import React,{useState} from 'react';
import {KeyRound,LockKeyhole,ShieldCheck,Trash2,ChevronDown,Globe} from 'lucide-react';
import {Tabs,Btn,Field,cn} from './core.jsx';
import {legacyLogin,webSubjects,webGroups,webAccounts,webCode,webRoute,webPairState} from '../shared/web-accounts.mjs';

function method(a){
  const mode=webRoute(a.subject,a.group==='qa'?'qa':'stage',a.system);
  if(mode==='rsa')return ['免滑块 · 接口登录','使用运营账号核验当前用户和权限菜单。','mint'];
  if(mode==='sso')return ['接口登录 · 可能需授权','可通过接口验证账号，网页要求统一授权时请在原窗口完成。','blue'];
  if(mode==='token')return ['免滑块 · 接口登录','独立的消费医疗账号，登录后仍会核对角色和菜单。','mint'];
  if(mode==='cipher')return ['预发免滑块 · 线上网页','预发接口首次登录自动加密并缓存。线上只使用授权网页。','blue'];
  if(a.subject==='hn'&&a.group==='qa')return ['统一授权','在对应的消费医疗窗口完成登录和授权。','sub'];
  if(a.subject==='nj'&&a.group==='qa'&&a.system==='medical-manage')return ['网页登录','使用南京运营后台的授权浏览器会话。','sub'];
  return ['按项目入口登录','项目登记对应入口后可用，未登记时不会尝试其他主体或环境。','sub'];
}
function Profile({a,options,set,Secret}){
  const [label,hint,color]=method(a);
  const state=webPairState(options,a),saved=k=>options.saved?.includes(k);
  const savedName=saved(a.username),savedPassword=saved(a.password);
  const changedName=savedName&&!!options.values[a.username]&&options.values[a.password]===undefined&&savedPassword;
  const legacy=a.id==='yc.consumer-admin.shared'&&saved(legacyLogin[1])?[legacyLogin[1],legacyLogin[2]]:
    a.id==='nj.consumer-admin.qa'&&saved(legacyLogin[0])?[legacyLogin[0]]:[];
  const removeLegacy=()=>set({values:{...options.values,...Object.fromEntries(legacy.map(k=>[k,'']))}});
  const change=(k,v)=>{
    const values={...options.values};
    if(v===undefined)delete values[k];else values[k]=v;
    if(k===a.username&&v===''&&savedPassword)values[a.password]='';
    set({values});
  };
  const pending=[a.username,a.password].some(k=>options.values[k]==='');
  return <article className="web-pair" aria-label={a.label}>
    <div className="row wrap"><b>{a.label}</b><span className={cn('web-method',color)}>{label}</span><span className="spacer"/>
      {changedName||state==='incomplete'?<small className="amber">待补全 · 将请你登录</small>:state==='ready'?<small className="mint">已填写</small>:<small className="sub">{pending?'保存后移除':state==='legacy'?'保留旧版预发凭据':'可选'}</small>}
    </div>
    <div className="form-grid">
      {[[a.username,'账号'],[a.password,'密码']].map(([k,name])=>
        <Field key={k} label={name} info={saved(k)&&options.values[k]===undefined&&!(changedName&&k===a.password)?<span className="saved">已加密</span>:null}>
          <Secret enabled label={a.name+a.envLabel+a.label+name} value={options.values[k]} change={v=>change(k,v)}
            saved={saved(k)&&!(changedName&&k===a.password)} placeholder={name==='密码'?'输入密码':'输入账号'}/>
        </Field>)}
    </div>
    <p className={changedName?'amber':'sub'}>{changedName?'更换账号后需重新填写密码，保存时将清除原密码。':hint}</p>
    {legacy.length>0&&<div className="row wrap"><small className="sub">{legacy.some(k=>options.values[k]==='')?'保存后移除旧版凭据':a.subject==='nj'?'旧版密码未绑定环境，不会自动使用。':'旧版接口密文仅用于预发。填写新凭据后将替换。'}</small>
      <Btn ghost small icon={Trash2} onClick={removeLegacy} disabled={legacy.some(k=>options.values[k]==='')}>移除旧值</Btn></div>}
  </article>;
}
export function WebAccounts({options,set,Secret}){
  const [subject,select]=useState(webCode(options.subject)||'hn');
  const [group,change]=useState(options.environment==='qa'?'qa':'shared');
  const rows=webAccounts.filter(a=>a.subject===subject&&a.group===group);
  const direct=rows.filter(a=>['rsa','token','cipher'].includes(webRoute(subject,group==='qa'?'qa':'stage',a.system)));
  const other=rows.filter(a=>!direct.includes(a));
  const profile=a=><Profile key={a.id} a={a} options={options} set={set} Secret={Secret}/>;
  return <section className="web-accounts">
    <div className="row wrap"><KeyRound size={16}/><strong>登录账号</strong><span className="sub">选填</span><span className="spacer"/>
      <small className="row sub"><LockKeyhole size={13}/>本机加密保存</small></div>
    <div className="web-scopes">
      <div><span className="sub">主体</span><Tabs aria="账号主体" value={subject} options={webSubjects} onChange={select} className="full"/></div>
      <div><span className="sub">环境</span><Tabs aria="账号环境" value={group} options={webGroups} onChange={change} className="full"/></div>
    </div>
    <p>预发和线上共用账号，登录会话独立。需要扫码或手动登录时，Codex 会提醒你在浏览器中完成授权。</p>
    <div className="web-profiles">{other.map(profile)}
      {direct.length>0&&<div className="web-subtitle row"><ShieldCheck size={15}/>免滑块接口登录</div>}
      {direct.map(profile)}
    </div>
    <details className="web-routes">
      <summary><Globe size={14}/>哪些入口可以直接登录？<ChevronDown size={14}/></summary>
      <p>银川测试运营后台、银川测试和预发消费医疗后台已登记免滑块登录接口。只需输入原密码，Pico 会在首次使用时加密并在本机复用。</p>
      <p>海南测试运营后台可以调用登录接口，网页仍可能要求统一授权。其他入口按实际页面验证，药房和合作方请按任务分别登录。</p>
    </details>
  </section>;
}

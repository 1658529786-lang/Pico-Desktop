// The shared environment describes only the vault slot. Authentication,
// browser state, task scope, URLs and permissions always use the real environment.
export const webSubjects=[['hn','海南'],['nj','南京'],['yc','银川']];
export const webGroups=[['qa','测试'],['shared','预发 / 线上']];
export const webSystems=[['medical-manage','运营后台'],['consumer-admin','消费医疗后台']];
export const webCode=value=>webSubjects.find(([id,name])=>value===id||value===name)?.[0];
export const webLabel=value=>webSubjects.find(([id,name])=>value===id||value===name)?.[1];
const existing={
  'hn.medical-manage.qa':['HOSPITAL_HN_QA_MANAGE_USERNAME','HOSPITAL_HN_QA_MANAGE_PASSWORD'],
  'yc.medical-manage.qa':['HOSPITAL_QA_MANAGE_USERNAME','HOSPITAL_QA_MANAGE_PASSWORD'],
  'yc.consumer-admin.qa':['AUTOMATED_TEST_TOKEN_USERNAME','HOSPITAL_QA_ADMIN_PASSWORD']
};
export const webAccounts=webSubjects.flatMap(([subject,name])=>webSystems.flatMap(([system,label])=>
  webGroups.map(([group,envLabel])=>{
    const id=[subject,system,group].join('.');
    const prefix=['PICO_WEB',subject,group,system==='medical-manage'?'MANAGE':'CONSUMER'].join('_').toUpperCase();
    const [username,password]=existing[id]||[prefix+'_USERNAME',prefix+'_PASSWORD'];
    return {id,subject,name,system,label,group,envLabel,username,password};
  })));
export function webSlot(subject,environment,system){
  if(!['qa','stage','product'].includes(environment))return null;
  return webAccounts.find(a=>a.subject===webCode(subject)&&a.system===system&&a.group===(environment==='qa'?'qa':'shared'))||null;
}
// Existing project definitions have distinct admin and operations identities.
// Additional environments can be stored now, but never imply an API is available.
export function webRoute(subject,environment,system){
  if(!webSlot(subject,environment,system))return 'manual';
  const id=[webCode(subject),system,environment].join('.');
  if(id==='yc.medical-manage.qa')return 'rsa';
  if(id==='hn.medical-manage.qa')return 'sso';
  if(id==='yc.consumer-admin.qa')return 'token';
  if(id==='yc.consumer-admin.stage')return 'cipher';
  return 'browser';
}
export const legacyLogin=['HOSPITAL_NJ_ADMIN_PASSWORD','HOSPITAL_STAGE_ADMIN_PASSWORD_CIPHER','PICO_WEB_OLD_STAGE_USERNAME'];
export const loginFields=[
  ...webAccounts.flatMap(a=>[[a.username,a.name+a.envLabel+a.label+'账号','secret'],[a.password,a.name+a.envLabel+a.label+'密码','secret']]),
  ...legacyLogin.map((k,i)=>[k,['南京旧版管理员密码','旧版预发管理员密文','旧版预发接口账号'][i],'secret'])
];
export const loginKeys=new Set(loginFields.map(([key])=>key));
export const usernameKeys=new Set(webAccounts.map(a=>a.username));
export function webPairState(options,slot){
  const present=k=>Object.hasOwn(options.values||{},k)?!!options.values[k]?.trim():!!options.saved?.includes(k);
  const user=present(slot.username),pass=present(slot.password);
  if(user&&pass)return 'ready';
  if(user||pass)return 'incomplete';
  if(slot.id==='yc.consumer-admin.shared'&&present(legacyLogin[1])&&present(legacyLogin[2]))return 'legacy';
  return 'empty';
}

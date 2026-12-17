// Personal plans, runs and retries share one boundary. PRDs, dispatches and
// queues still use the project's full regression planner.
import {join,resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {isId} from '../shared/schema.mjs';
import {isBusinessCase} from './business-cases.mjs';

export const personalTask=id=>typeof id==='string'&&/^hud-[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id);
const caseId=id=>isId(id)&&/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id);
const list=v=>Array.isArray(v)?v:[];
const label=v=>typeof v==='string'?v:'';

export function continuation(run,runId){
  if(!personalTask(run?.taskId)||!isId(runId)||run.runId!==runId||run.mode!=='run'||!caseId(run.caseId)||
    !Number.isSafeInteger(run.caseVersion)||run.caseVersion<1||!label(run.executor)||!Date.parse(run.finishedAt)||
    !['','ios','android'].includes(run.platform??'')||run.workerDispatch||run.fixReceiptId||run.changeImpactId||
    !['BLOCKED','ERROR'].includes(run.status))return;
  const steps=list(run.steps).filter(s=>s&&['BLOCKED','ERROR'].includes(s.status));
  const blockers=[...list(run.blockers),run.blocker,...steps.map(s=>s.blocker)].filter(Boolean);
  const codes=blockers.map(b=>label(b.code));
  const reason=[run.message,...steps.map(s=>s.message),...blockers.map(b=>b.nextAction)].map(label).join(' ');
  const login=codes.some(code=>/(?:^|_)(?:AUTH|LOGIN|SSO|SESSION|SIGN_IN)_REQUIRED$/.test(code))||
    /(?:需要?|请|等待|未|缺少|跳转|停在|重新|协助|人工|完成|进行|要求).{0,30}(?:登录|登陆|扫码|验证码|授权)|(?:登录|登陆|会话|授权).{0,8}(?:超时|失效|已过期|已结束|未完成|已关闭)|(?:login|sign[ -]?in|authentication) required/i.test(reason);
  if(run.status==='ERROR'&&!login)return;
  let mode=login?'login':'retry';
  // Legacy runners don't emit login IPC. Opt in only in the selected child's isolated session.
  if(login&&run.scope?.subject==='海南'&&run.scope?.environment==='qa'){
    if(run.executor==='web-coupon-browser')mode='manage';
    if(run.executor==='consumer-agreements-browser')mode='consumer';
    if(run.executor==='h5-pharmacy-browser'&&codes.includes('H5_PATIENT_SESSION_REQUIRED'))mode='sms';
  }
  return {taskId:run.taskId,runId,caseId:run.caseId,version:run.caseVersion,executor:run.executor,
    platform:run.platform||'',subject:label(run.scope?.subject),environment:label(run.scope?.environment),mode};
}

export function checkCase(target,entry){
  if(!entry||entry.id!==target.caseId||entry.version!==target.version||
     (entry.platformExecutors?.[target.platform]??entry.executor)!==target.executor||
     label(entry.scope?.subject)!==target.subject||label(entry.scope?.environment)!==target.environment||
     (target.platform&&!Object.hasOwn(entry.platformExecutors||{},target.platform)))
    throw Error('用例版本、环境或终端已变化。请在用例库核对后重新运行。');
  if(entry.prerequisiteCases?.length)throw Error('这条用例需要前置结果。请在用例库核对前置用例后重新运行。');
  if(!isBusinessCase(entry))throw Error('这条用例不支持单独运行，请在用例库选择业务场景。');
}

// Executed in the project subprocess only. Never load workspace code into Electron.
export async function runContinuation(target,root=process.cwd()){
  const {taskId,caseId:id,platform,mode}=target;
  const fresh=mode==='plan'||mode==='run';
  if(!caseId(id)||!['ios','android',''].includes(platform)||(mode==='plan'?taskId!=null:!personalTask(taskId))||
    (fresh?target.runId!=null:!isId(target.runId)||!['sms','login','consumer','manage','retry'].includes(mode)))
    throw Error('请重新选择当前任务中的用例。');
  const load=name=>import(pathToFileURL(join(root,name)).href);
  const agent=await load('agent.mjs');
  // Platform validation on a full graph can fail for unrelated cases. The
  // project's runPlannedCases validates the platform on our exact selection.
  const plan=await agent.planCases([id]);
  const selected=list(plan?.cases).filter(c=>c?.id===id);
  if(selected.length!==1||plan.status&&plan.status!=='MAPPED'||plan.unmatched?.length||
    selected[0].role&&selected[0].role!=='requested')throw Error('无法确认所选用例，请刷新用例库后重试。');
  const entry=selected[0];
  checkCase(target,entry);
  const summary={cases:[{id,name:label(target.name)||label(entry.name)}]};
  if(mode==='plan')return {plan:summary};
  if(process.env.PICO_BROWSER_MODE==='codex-desktop'&&
    [target.executor,entry.executor,entry.selectedExecutor].some(value=>/(?:^|-)browser$/.test(value||'')))
    throw Error('此旧用例会另开浏览器。请从「新建提测」选择 Web，由 Codex 桌面会话使用已授权的普通浏览器。');
  const chosen=entry.relatedCases?.length||platform?{...entry,relatedCases:[],
    ...(platform&&{selectedExecutor:target.executor})}:entry;
  const single={...plan,requested:[id],cases:[chosen],...(platform&&{platform})};
  let results;
  if(mode==='sms'){
    const {withHainanH5InteractiveSession}=await load('work/hainan-h5-interactive-session.mjs');
    results=await withHainanH5InteractiveSession(interactiveH5Session=>
      agent.executePlannedCases(single,taskId,{interactiveH5Session}));
  }else{
    if(mode==='manage'){
      delete process.env.HOSPITAL_HN_QA_MANAGE_STORAGE_STATE;
      delete process.env.HOSPITAL_HN_QA_MANAGE_PASSWORD_BROWSER;
      process.env.HOSPITAL_HN_QA_MANAGE_INTERACTIVE='1';
    }
    if(mode==='consumer')process.env.HOSPITAL_HN_QA_CONSUMER_INTERACTIVE='1';
    results=await agent.runPlannedCases(single,taskId);
  }
  const r=results?.[0];
  if(results?.length!==1||r?.caseId!==id||r.caseVersion!==target.version||!isId(r.runId)||r.runId===target.runId||
     r.taskId&&r.taskId!==taskId||!['PASS','FAIL','BLOCKED','ERROR'].includes(r.status))
    throw Error('无法核对本轮用例结果，请查看任务中的执行记录。');
  // H5 may return the full run including observations. Keep it out of IPC and clipboard output.
  return {taskId,plan:summary,results:[{caseId:id,caseVersion:r.caseVersion,
    runId:r.runId,status:r.status,message:label(r.message),scope:{subject:target.subject,environment:target.environment}}]};
}

async function main(){
  try{
    let input='';
    for await(const chunk of process.stdin.setEncoding('utf8'))input+=chunk;
    const report=await runContinuation(JSON.parse(input));
    console.log(JSON.stringify(report));
    process.exitCode=report.results?({PASS:0,FAIL:1,ERROR:2,BLOCKED:3})[report.results[0].status]:0;
  }catch(error){
    console.error(error.message);
    process.exitCode=2;
  }
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))void main();

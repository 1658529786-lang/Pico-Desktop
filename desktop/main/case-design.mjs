// Bound to a single real lead and its registered PRD. No device or worker
// operations, arbitrary arguments, executable text, or caller-selected paths.
import {createHash} from 'node:crypto';
import {tmpdir} from 'node:os';
import {join,relative} from 'node:path';
import {lstat,mkdtemp,readFile,realpath,rmdir,unlink,writeFile} from 'node:fs/promises';
import {atomic,scrub} from './config.mjs';
import {localFolder} from './materials.mjs';
import {inspectText} from './note-policy.mjs';
import {caseText,standard,openDecision,noteKinds,isDecisionNote,notesForReport} from '../shared/acceptance.mjs';

const word=(maxLength=240)=>({type:'string',minLength:1,maxLength});
const choice=list=>({type:'string',enum:list});
const object=properties=>({type:'object',properties,additionalProperties:false,required:Object.keys(properties)});
const list=(items,maxItems)=>({type:'array',items,maxItems});
const channels=['web','miniapp','app','h5'],methods=['blackbox','whitebox','both'];
const fields={title:word(72),precondition:word(),action:word(),pass:word(400),fail:word(400),
  evidence:{...word(),description:'指定需要保留的事实。普通只读通过证据写同笔脱敏页面观察记录，明确现场、字段和实际位置。项目、原文、用户要求或发现缺陷时必须另行截图。'},channel:choice(channels),verification:choice(methods)};
export const designSpec={type:'function',name:'pico_case_design',deferLoading:false,
  description:'仅主会话。一次提交一个原文 gapId 的全部明确用例，校验标准后在当前项目 resolve-requirement-gap，并返回实际编号和 get-requirement-candidates。basis 写本期原文依据。每例有独立前提、动作、可观察的通过与不通过条件、取证要求。notes 仅记录未明确项或未覆盖原因，point 写事实，impact 写受影响范围或恢复条件。没有填 []。同段新增记录自动合并去重。全段不明确可只记 notes，不创建猜测用例。所有文字脱敏。不能派单或授予权限。',
  inputSchema:object({gapId:word(96),basis:word(1400),criteria:list(object(fields),100),
    notes:list(object({kind:choice(Object.keys(noteKinds)),point:word(260),impact:word(260)}),40)})};

const reply=(success,text)=>({success,contentItems:[{type:'inputText',text}]});
export const missingDesign=()=>reply(false,'未取得本轮登记结果。先查原任务计划与已登记编号，保留原文，不重复登记。未登记的明确项可用项目入口按同样格式补录。');
const keyOf=id=>createHash('sha256').update(id.toLowerCase()).digest('hex');
const idOK=id=>typeof id==='string'&&/^[\w-]{1,96}$/.test(id);
const tidy=(s,max=240)=>typeof s==='string'&&s.trim()===s&&s.length>0&&s.length<=max&&!/[\p{Cc}\p{Cf}]/u.test(s);
const only=(v,keys)=>!!v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const clean=(s,config)=>scrub(s,config)===s&&!inspectText('note.md',s).length&&
  !/(?:[a-z]:[\\/]+Users[\\/]|https?:\/\/[^\s"\\]*[?@]|bearer\s+\S+|claimToken|set-cookie|accessToken|[\w.+-]+@[\w.-]+\.[a-z]{2,})/iu.test(s);
const fileName='pico-case-notes.json';
async function readLocal(folder,name,limit){
  const path=join(folder,name);
  const info=await lstat(path).catch(e=>{if(e.code!=='ENOENT')throw e;});
  if(!info)return;
  if(!info.isFile()||info.size>limit||relative(path,await realpath(path)))throw Error('材料位置不符。');
  return JSON.parse((await readFile(path,'utf8')).replace(/^\uFEFF/,''));
}
const matching=(file,id,ids,config)=>file?.schemaVersion===1&&file.taskId===id&&Array.isArray(file.entries)&&
  file.entries.length<=1024&&new Set(file.entries.map(e=>e.gapId)).size===file.entries.length&&
  file.entries.every(e=>ids.has(e.gapId)&&Array.isArray(e.notes)&&e.notes.length<=40&&e.notes.every(isDecisionNote)&&
    tidy(e.basis,1400)&&clean(JSON.stringify([e.notes,e.basis]),config));

// Separate notes are never input to coverage, claims, verdicts, or the signed
// team report. Only the local reading/copy view gets a labelled appendix.
export function reportAppendix(file,id,req,config,report){
  if(!report||!file||!Array.isArray(req?.intakeGaps)||req.taskId!==id)return '';
  const ids=new Set(req.intakeGaps.map(g=>g.id));
  if(!matching(file,id,ids,config))return '';
  return notesForReport(file.entries.flatMap(e=>e.notes));
}

export function designError(args,config){
  if(!only(args,['gapId','basis','criteria','notes'])||!idOK(args.gapId)||!tidy(args.basis,1400)||
     !Array.isArray(args.notes)||args.notes.length>40||!Array.isArray(args.criteria)||args.criteria.length>100)
    return '请按原文编号、依据、用例和记录四项登记。';
  if(!args.notes.every(isDecisionNote))return '样本、证据、环境、范围与权限请分别记入 sample、evidence、environment、scope 或 access。只有原文歧义、遗漏使用 ambiguous 或 missing。';
  const seen=new Set();
  for(const [i,c] of args.criteria.entries()){
    const issue='第 '+(i+1)+' 项';
    if(!only(c,Object.keys(fields))||!channels.includes(c.channel)||!methods.includes(c.verification)||
       !Object.keys(fields).every(k=>tidy(c[k],fields[k].maxLength)))return issue+'请填齐独立用例的全部字段并检查长度。';
    const text=caseText(c);
    if(!standard(text)||openDecision(c.title)||openDecision(c.precondition)||openDecision(c.action)||
       openDecision(c.evidence)||/【(?:需求疑问|待确认|执行条件)】/u.test(text))
      return issue+'需写明可判断的通过和不通过条件。证据不足单记执行条件，原文歧义记 notes，其余用例照常登记。';
    const key=[c.channel,c.verification,text].join('\n');
    if(seen.has(key))return issue+'与前项重复。';
    seen.add(key);
  }
  if(!clean(JSON.stringify(args),config))return '仅登记脱敏后的依据和可观察标准。';
}

async function register(input,run){
  const dir=await mkdtemp(join(tmpdir(),'pico-case-'));
  const file=join(dir,'design.json');
  try{
    await writeFile(file,JSON.stringify(input),{flag:'wx',mode:0o600});
    return await run(['resolve-requirement-gap',file]);
  }finally{
    await unlink(file).catch(()=>{});
    await rmdir(dir).catch(()=>{});
  }
}
async function candidates(run,id,records,config){
  const value=await run(['get-requirement-candidates',id]);
  if(value?.taskId!==id||!Array.isArray(value.criteria))return;
  const rows=value.criteria.filter(r=>records.some(c=>c.criterionId===r.criterionId)).map(
    ({criterionId,channel,verification,candidates,partialCases})=>({criterionId,channel,verification,candidates,partialCases}));
  const text=JSON.stringify(rows);
  if(records.some(c=>rows.filter(r=>r.criterionId===c.criterionId).length!==1)||
     rows.some(r=>!Array.isArray(r.candidates))||text.length>14000||!clean(text,config))return;
  return rows;
}

export function designForLead({plan,options,project}){
  const {taskId:id}=plan,{config,signal,checkpoint,preparationSignal}=options;
  if(plan.registered!==true||plan.picoStarter===1||plan.mode!=='chat'||!Array.isArray(plan.gaps)||
     !/^chat-prd-[a-f0-9]{64}$/.test(id)||!config?.workspace||config.workspace!==options.cwd||
     !plan.scope?.subject||!plan.scope.environment)return;
  const measure=options.measure||((_,fn)=>fn());
  const busy=new Set();
  let tail=Promise.resolve();
  const run=args=>{
    signal.throwIfAborted();checkpoint?.();
    const scoped=AbortSignal.any([signal,preparationSignal].filter(Boolean));
    return project?project(args):import('./codex-run.mjs').then(m=>m.projectCommand({...options,signal:scoped},args));
  };
  async function apply(args){
    const {gapId,basis,notes}=args;
    const root=await localFolder(config.workspace,'outputs','tasks',id);
    const req=await readLocal(root,'requirement.json',4*1024*1024);
    if(req?.taskId!==id||req.picoStarter===1||req.scope?.subject!==plan.scope.subject||
       req.scope.environment!==plan.scope.environment||!Array.isArray(req.intakeGaps)||
       req.intakeGaps.filter(g=>g.id===gapId).length!==1)return reply(false,'原文编号或范围与本任务不符。请核对原计划。');
    const criteria=args.criteria.map(c=>({text:caseText(c),channel:c.channel,verification:c.verification}));
    const ids=new Set(req.intakeGaps.map(g=>g.id));
    const ledger=await readLocal(root,fileName,1024*1024)??{schemaVersion:1,taskId:id,entries:[]};
    if(!matching(ledger,id,ids,config))return reply(false,'本轮记录与原文不符。已保留原文件，请沿原任务核对。');
    const previous=ledger.entries.find(e=>e.gapId===gapId);
    if(!criteria.length&&!notes.length&&!previous)return reply(false,'请登记明确用例或写下独立的未覆盖原因。');
    let next,recorded=previous?.notes||[];
    if(notes.length||previous&&!criteria.length){
      // An empty notes list on a case submission never erases a prior issue.
      // Only an explicit notes-only follow-up with a new basis can clear it.
      if(!notes.length&&basis===previous.basis)return reply(false,'清除原记录需要新的核实依据。');
      const distinct=new Map();
      if(notes.length)for(const n of [...recorded,...notes])distinct.set(JSON.stringify([n.kind,n.point,n.impact]),n);
      recorded=[...distinct.values()];
      if(recorded.length>40||!previous&&ledger.entries.length>=1024)
        return reply(false,'该段记录超出容量。请保留已登记内容，把新增问题单列在报告末尾。');
      next=JSON.stringify({...ledger,entries:[...ledger.entries.filter(e=>e.gapId!==gapId),{gapId,basis,notes:recorded}]});
      if(Buffer.byteLength(next)>1024*1024)return reply(false,'本任务记录已满。请在原任务材料中保留其余依据。');
    }
    const stored=[];
    if(criteria.length){
      const result=await register({taskId:id,gapId,basis,criteria},run);
      if(result?.schemaVersion!==1||result.taskId!==id||result.gapId!==gapId||result.basis!==basis||
         !Array.isArray(result.criteria)||result.criteria.length!==criteria.length)return missingDesign();
      for(const [i,c] of criteria.entries()){
        const value=result.criteria[i];
        if(value?.id!=='resolved-'+keyOf(gapId)+'-'+(i+1)||value.channel!==c.channel||
           value.verification!==c.verification||value.text!==c.text)return missingDesign();
        stored.push({criterionId:value.id,title:args.criteria[i].title});
      }
    }
    if(next)await atomic(join(root,fileName),next);
    const data={taskId:id,gapId,criteria:stored,notes:recorded.length};
    if(stored.length){
      const rows=await candidates(run,id,stored,config).catch(()=>undefined);
      if(rows)data.candidates=rows;
      else data.next='已登记成功。只补查 get_requirement_candidates，勿重复登记。';
    }
    return reply(true,JSON.stringify(data));
  }
  return {spec:designSpec,async run(args){
    if(signal.aborted||preparationSignal?.aborted||options.pausing?.())return missingDesign();
    const issue=designError(args,config);
    if(issue)return reply(false,issue);
    if(busy.has(args.gapId))return reply(false,'同段原文正在登记，请先核对原任务。');
    busy.add(args.gapId);
    const task=tail.then(()=>{
      signal.throwIfAborted();checkpoint?.();
      return measure('caseDesign',()=>apply(args));
    });
    tail=task.catch(()=>{});
    try{return await task;}finally{busy.delete(args.gapId);}
  }};
}

// A legacy criterion may have a concrete expected result without sections.
// A new manual packet must have a standard, here or in its observation. A
// contradictory expected result cannot be repaired by a different basis.
export function needsDesign(plan,order,strict=true){
  if(!order?.observation||order.status!=='queued'||order.chatId)return false;
  const row=plan.criteria?.find(c=>c.criterionId===order.criterionId);
  if(typeof row?.expected!=='string')return false;
  if(standard(row.expected))return false;
  if(openDecision(row.expected)||/^(?:不?符合预期|待补充|正常|通过)[。.]?$/u.test(row.expected.trim()))return true;
  return (strict||row.expected.includes('【通过】'))&&/^resolved-[0-9a-f]{64}-\d+$/.test(row.criterionId)&&!standard(order.observation.basis);
}

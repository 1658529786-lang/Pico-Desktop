import {isId} from '../shared/schema.mjs';
import {scrub} from './config.mjs';
import {projectCommand} from './codex-run.mjs';

const codes=new Set(['MISSING','INVALID','INVALID_TOPIC','STALE','UNREADABLE','NO_EVIDENCE',
  'SEARCH_UNAVAILABLE','NOT_FOUND','PENDING']);
const business=new Set(['PASS','FAIL','ERROR','BLOCKED','NOT_RUN','PARTIAL','INCOMPLETE']);

// Validate the structured response of the project checker, never the filename,
// the output of a chat or the exit code of a shell command.
export async function inspectKnowledge({id,record,config,rt,signal=AbortSignal.timeout(45000),call=projectCommand}){
  if(!isId(id)||!record?.requirement||record.id!==id||record.requirement.taskId!==id)
    throw Error('请选择已登记的提测任务。');
  if(record.requirement.picoStarter===1)throw Error('通用本地项目没有团队知识回执。');
  const payload=await call({rt,config,signal},['check-knowledge',id]);
  const result=payload?.knowledge;
  if(payload?.taskId!==id||!result||!['complete','incomplete'].includes(result.status))
    throw Error('未取得当前任务的核对结果，请重新核对。');
  const list=value=>Array.isArray(value)?value.slice(0,30):[];
  const label=value=>typeof value==='string'?scrub(value.replace(/\s+/g,' ').trim().slice(0,260),config):'';
  const gaps=list(result.gaps).map(label).filter(Boolean);
  const topics=list(result.topics).map(item=>({query:label(item?.query),note:label(item?.note),
    outcome:label(item?.outcome),count:list(item?.evidence).filter(s=>typeof s==='string'&&s).length}));
  const complete=result.status==='complete';
  if(complete&&(gaps.length||result.code||!topics.length||topics.some(t=>!t.count||!t.query||!t.note||
    !['新增','修订','复用无变化'].includes(t.outcome))))throw Error('回执缺少核验依据，请检查本次项目返回的结果。');
  return {code:complete?'COMPLETE':codes.has(result.code)?result.code:'UNKNOWN',
    verdict:business.has(payload.overallStatus)?payload.overallStatus:'',
    at:Date.now(),topics,gaps};
}

// A single follow-up is allowed only in the existing lead session after all
// dispatches have yielded. Never fill evidence on behalf of an executor.
export function needsKnowledgeReview(plan){
  return plan?.picoStarter!==1&&plan?.registered===true&&plan.knowledgeComplete!==true&&
    ['empty','done','review'].includes(plan.dispatchQueue?.action)&&!plan.dispatchQueue.running?.length&&
    plan.knowledge?.status==='incomplete'&&['MISSING','STALE'].includes(plan.knowledge.code)&&
    /^[a-f0-9]{64}$/.test(plan.reportDigest)&&(
      plan.criteria?.length>0||plan.runCount>0||plan.dispatches?.length>0);
}

export const closeoutRule='本轮没有可继续的派单时，先按原项目生成报告，再用 get_chat_prd_plan 取得本轮 reportDigest，按 TESTING.md 核对原任务的 knowledge-receipt.md 和正式笔记。按验收项分列项目笔记、团队检索与 Obsidian 的实查时间、范围、原笔记、命中或零命中、复搜及证据。区分未调用、无命中和待复核，按主体、环境、样本和轮次分别记录。尚无现场证据时按业务主题列为待补证并写清恢复条件，保留已有真实回执。不能用占位内容、伪造复搜、补写他人回执或直接替换旧摘要通过核验。写后重新生成报告并核对 knowledge，分别汇报知识和业务结果。';

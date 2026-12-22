// Acceptance wording is bound to the original gap by the project. These
// sections survive the project's whitespace normalization and receipt hashes.
export const parts=['前提','操作','通过','不通过','证据'];
const markers=/【(前提|操作|通过|不通过|证据)】/gu;
const uncertain=/(?:待(?:确认|确定|明确|核实|核对|核验|澄清|定夺|补充|补证|查证|沟通|判定|定)|尚不明确|尚未(?:明确|定义|确定)|不确定|需(?:产品|业务|上游)?确认后|(?:暂)?(?:无法|不能)判(?:断|定)|视情况|再议|另行确认|有待商榷|(?:以|按)(?:现场|实际|产品确认)为准|(?:未|不)?符合预期$|[?？]|(?:^|\b)(?:tbd|tbc|todo|unknown)(?:$|\b))/iu;
const vague=/^(?:未|无|不)?(?:符合(?:需求|预期|要求|规定)|满足(?:需求|预期|要求)|(?:页面|功能|显示|展示|结果|表现|操作|字段|状态|流程|校验|接口)?(?:正常|异常|正确|错误|成功|失败|有误)|按(?:预期|需求)|通过|不通过|同上|相反|反之|其他|否则|无|待定|见(?:需求|文档|上文|原文)|ok|pass|fail|n\/a)$/iu;
const normalized=s=>s.normalize('NFKC').replace(/[\s.,，。！!、；;：:]/gu,'').toLowerCase();
export const openDecision=s=>typeof s!=='string'||uncertain.test(s.replace(/[“「『"‘][^”」』"’]{1,36}[”」』"’]/gu,'')
  .replace(/(?:状态|标签|文案)(?:为|是|设为|显示)?待确认(?:状态)?/gu,'').trim());
export function standard(text){
  if(typeof text!=='string'||text.length>8000)return;
  const matches=[...text.matchAll(markers)];
  if(matches.length!==parts.length||matches.some((m,i)=>m[1]!==parts[i]))return;
  const title=text.slice(0,matches[0].index).trim();
  const fields=matches.map((m,i)=>text.slice(m.index+m[0].length,matches[i+1]?.index).trim());
  if(!title||fields.some(v=>!v||vague.test(normalized(v)))||fields.slice(2,4).some(v=>
    openDecision(v)||normalized(v).length<3)||normalized(fields[2])===normalized(fields[3]))return;
  return {title,fields};
}
export function caseText({title,precondition,action,pass,fail,evidence}){
  return [title,...[precondition,action,pass,fail,evidence].map((s,i)=>'【'+parts[i]+'】'+s)].join(' ');
}

export const noteKinds={ambiguous:'原文有歧义',missing:'需求遗漏',sample:'缺少样本',evidence:'缺少证据',
  access:'权限受限',environment:'环境未就绪',scope:'超出本轮范围'};
export const isQuestion=k=>k==='ambiguous'||k==='missing';
const conditionWords=/缺少(?:可用)?(?:样本|权限|账号|证据)|(?:无|未获)(?:独立)?(?:样本|权限|证据|授权)|未登录|环境(?:不可用|未就绪)|没有(?:可用)?(?:样本|权限|证据)|缺少同笔|未提供(?:订单|账号|样本|权限)|浏览器(?:离线|未连接)/u;
export function isDecisionNote(n){
  return n&&Object.keys(n).length===3&&Object.hasOwn(noteKinds,n.kind)&&
    [n.point,n.impact].every(s=>typeof s==='string'&&s.trim().length>=2&&s.length<=260&&!/[\u0000-\u001f\u007f]/u.test(s))&&
    !(isQuestion(n.kind)&&conditionWords.test(n.point));
}
export function notesForReport(notes=[]){
  const items=notes.filter(isDecisionNote);
  const section=(heading,list)=>list.length?'\n\n## '+heading+'\n'+[...new Set(list.map(n=>'- '+noteKinds[n.kind]+' · '+n.point+'（'+n.impact+'）'))].join('\n'):'';
  return section('未覆盖范围与执行条件',items.filter(n=>!isQuestion(n.kind)))+
    section('需求未明确项',items.filter(n=>isQuestion(n.kind)));
}
// A missing sample is never evidence of failure. Classify a blocked receipt
// for display only. Preserve its original evidence and text for audit.
export function limitation(text){
  if(/(?:视口|文档可见区域|页面显示)[^。\n]{0,36}(?:严重裁切|被裁切|出现裁切|遭裁切|受裁切|过小|受限|异常缩小)|因(?:文档)?视口裁切/u.test(text))return '页面显示受限';
  if(/(?:截图|取证).{0,20}(?:归档|落盘|持久化|保存)/u.test(text))return '缺少证据';
  if(/权限|身份|授权|登录|角色/u.test(text)&&!/同笔|同单|样本|独立来源/u.test(text))return '权限受限';
  if(/缺少样本|样本|无数据|无可用订单|无匹配订单/u.test(text))return '缺少样本';
  if(/同笔|同单|独立来源|取证|证据|补证|来源依据/u.test(text))return '缺少证据';
  if(/设备|网络|离线|环境|扩展|浏览器|服务不可用/u.test(text))return '环境未就绪';
  return '执行受阻';
}

// Only change the local reading/copy view. The project keeps the original
// Markdown, its receipt, and every piece of supporting evidence.
const questionHeading='## 需求未明确项';
const noQuestions=/^(?:[-*+]\s+)?(?:(?:暂无|没有|无)(?:需求未明确项|未明确项|需求疑问)?|本(?:次|轮)(?:字段位置检查|检查|验收|测试)?(?:暂无|没有|无)(?:需求未明确项|未明确项|需求疑问))[。.!！]?$/u;
function separateQuestions(markdown,groups){
  if(!markdown.includes(questionHeading))return markdown;
  const body=[],section=[],local=[];
  let taking=false,fence;
  const finish=()=>{
    const value=section.join('\n').trim();
    if(value&&!noQuestions.test(value))local.push(value);
    section.length=0;
  };
  let changed=false;
  for(const line of markdown.split(/\r?\n/u)){
    if(fence){
      const end=/^ {0,3}(`{3,}|~{3,})\s*$/u.exec(line)?.[1];
      if(end&&end[0]===fence[0]&&end.length>=fence.length)fence=null;
    }else{
      const start=/^ {0,3}(`{3,}|~{3,})/u.exec(line);
      if(start)fence=start[1];
      else if(/^ {0,3}#{1,2}(?:\s|$)/u.test(line)){
        if(taking)finish();
        taking=line.trim()===questionHeading;
        if(taking){changed=true;continue;}
      }
    }
    (taking?section:body).push(line);
  }
  if(!changed||fence)return markdown;
  if(taking)finish();
  for(const group of local)groups.add(group);
  return body.join('\n').trimEnd();
}
export function reportForReading(report,appendix='',warning=''){
  const groups=new Set();
  const main=separateQuestions(report,groups);
  const extra=separateQuestions(appendix,groups);
  const prefix=main+extra+warning;
  if(!groups.size)return prefix;
  return [prefix.trimEnd(),questionHeading+'\n'+[...groups].join('\n\n')].filter(Boolean).join('\n\n');
}

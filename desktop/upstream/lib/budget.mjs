import { iso } from './common.mjs';

const targetMs=300000;
const stages={
  accepted:'等待调度',documents:'读取需求与技术文档',design:'生成验收项草稿',deployment:'核对测试环境部署',
  binding:'登记测试任务',queue:'等待执行端接单',execution:'已进入执行',result:'核对结果与证据',done:'本轮结束'
};
// Intervals from our own monotonic measurements and trusted local QA receipts only.
// Count overlaps once. Give the document transfer precedence for the breakdown.
function union(ranges) {
  let last=0,total=0;
  for (const [start,end] of ranges.sort((a,b)=>a[0]-b[0])) {
    total+=Math.max(0,end-Math.max(start,last));
    last=Math.max(last,end);
  }
  return total;
}
export function recordWait(t,kind,from,to) {
  if (!['network','model'].includes(kind) || !Number.isSafeInteger(from) || !Number.isSafeInteger(to) || to<=from) return;
  const waits=t.waits??=[];
  const last=waits.at(-1);
  if (last && last.kind===kind && from>=last.from && from<=last.to) last.to=Math.max(last.to,to);
  else if (waits.length<1024) waits.push({kind,from,to});
}
export function budget(t,now) {
  const start=Date.parse(t.timing.receivedAt);
  const started=t.timing.executionStartedAt;
  const end=Math.max(start,started ? Date.parse(started):now);
  const elapsedMs=end-start;
  const waits=(t.waits??[]).map(w=>({kind:w.kind,range:[Math.max(start,w.from),Math.min(end,w.to)]}))
    .filter(w=>w.range[1]>w.range[0]);
  const networkMs=union(waits.filter(w=>w.kind==='network').map(w=>w.range));
  const excludedMs=union(waits.map(w=>w.range));
  const countedMs=elapsedMs-excludedMs;
  const state=started ? (countedMs<=targetMs?'MET':'MISSED'):
    countedMs>targetMs?'OVERDUE':countedMs>=240000?'AT_RISK':'IN_PROGRESS';
  return {targetMs,state,elapsedMs,excludedMs,networkMs,modelMs:excludedMs-networkMs,countedMs,
    remainingMs:Math.max(0,targetMs-countedMs),stage:stages[t.stage??'accepted'],
    ...(started ? {reason:t.delayReason ?? '已开始执行'}:{reason:t.blocker?.reason ?? stages[t.stage??'accepted']})};
}
export function markExecution(t,at,events) {
  if (!t.timing.executionStartedAt) {
    if (!Number.isFinite(at) || at<Date.parse(t.packetAt??t.timing.handedOffAt)) throw Error('INVALID_START');
    // The consumer may claim between durable publication and the producer's
    // acknowledgement. A verified claim bounds the handoff time in that race.
    if (at<Date.parse(t.timing.handedOffAt)) t.timing.handedOffAt=iso(at);
    t.timing.executionStartedAt=iso(at);
  }
  if (!t.started) {
    events.push(['test.started',{builds:t.builds}]);
    t.started=true;
  }
  t.stage='execution';
  t.status='RUNNING';
  delete t.issue;
  delete t.blocker;
}

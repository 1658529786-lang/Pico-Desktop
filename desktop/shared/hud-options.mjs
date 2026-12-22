// A single set of durable desktop preferences, shared by settings, the
// island and the mixed-version settings reader. Unknown fields are discarded.
export const hudDefaults=Object.freeze({
  placement:'center',expand:'hover',topmost:true,opacity:100,showTask:true,showDevices:true,
  showSessions:true,showQuota:true,quotaMode:'remaining',range:'24h',sessionCount:3,
  projectOnly:false,privateTitles:false,needsInput:true,taskFinished:false,quotaAlert:0,
  hiddenSources:Object.freeze([])
});
const enums={
  placement:['left','center','right'],expand:['hover','click'],opacity:[80,90,100],
  sessionCount:[1,3,5],quotaMode:['consumed','remaining'],range:['24h','7d','30d'],quotaAlert:[0,80,90,95]
};
export function hudOptions(value,strict=false){
  const result={...hudDefaults,hiddenSources:[]};
  if(!value||typeof value!=='object'||Array.isArray(value)){
    if(strict)throw Error('Pico HUD 显示设置无效。');
    return result;
  }
  for(const [k,v] of Object.entries(value)){
    const valid=k==='hiddenSources'?Array.isArray(v)&&v.length<=64&&v.every(s=>typeof s==='string'&&/^[a-z0-9_-]{1,64}$/i.test(s)):
      Object.hasOwn(enums,k)?enums[k].includes(v):Object.hasOwn(hudDefaults,k)&&typeof v==='boolean';
    if(valid)result[k]=k==='hiddenSources'?[...new Set(v)]:v;
    else if(strict)throw Error('请核对 Pico HUD 的显示、来源和提醒设置。');
  }
  return result;
}
export function quotaText(used,mode){
  if(!Number.isFinite(used))return '—';
  const n=Math.max(0,Math.min(100,used));
  return Math.round(mode==='consumed'?n:100-n)+'%';
}
export function islandShape(config,wide,taskCount=1,sessionCount){
  const h=hudOptions(config?.hud),small=config?.compact==='small';
  if(!wide)return {width:small?204:286,height:small?44:50};
  const sessions=config?.agentHud&&h.showSessions;
  const rows=Math.min(5,Math.max(1,Math.trunc(taskCount)||1));
  const sessionRows=Number.isSafeInteger(sessionCount)?Math.max(1,Math.min(h.sessionCount,sessionCount)):h.sessionCount;
  const height=109+(h.showTask?(rows===1?91:rows*65+30):0)+(h.showDevices?48:0)+(sessions?33+40*sessionRows:0)+(config?.agentHud&&h.showQuota?46:0);
  return {width:372,height};
}

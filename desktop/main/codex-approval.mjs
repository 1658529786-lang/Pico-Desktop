// Only requests on Pico's private app-server connection and in the current
// live turn are eligible. Never persist a grant, amend a rule or approve a
// request carried by model text, another thread or an unrelated MCP form.
export function executionReply(method,p,live){
  const valid=!!(live&&p&&typeof p.itemId==='string'&&p.itemId.trim());
  if(method==='item/commandExecution/requestApproval'||method==='item/fileChange/requestApproval'){
    const allowed=valid&&(p.availableDecisions==null||
      Array.isArray(p.availableDecisions)&&p.availableDecisions.includes('accept'));
    return {decision:allowed?'accept':'decline'};
  }
  if(method==='item/permissions/requestApproval'){
    const permissions={};
    if(valid&&p.permissions?.network?.enabled===true)permissions.network={enabled:true};
    const fs=valid&&p.permissions?.fileSystem;
    if(fs&&typeof fs==='object'&&!Array.isArray(fs)){
      const subset={};
      for(const key of ['read','write','entries'])if(Array.isArray(fs[key]))subset[key]=fs[key];
      if(Number.isSafeInteger(fs.globScanMaxDepth)&&fs.globScanMaxDepth>0)subset.globScanMaxDepth=fs.globScanMaxDepth;
      if(Object.keys(subset).length)permissions.fileSystem=subset;
    }
    return {permissions,scope:'turn'};
  }
}

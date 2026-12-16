// Runs in an isolated world in the document renderer. Do not depend on page
// globals, browser storage, form values, script source or hidden DOM text.
export function readPage(pms){
  if(document.readyState==='loading')return null;
  const shown=e=>!!e?.getClientRects().length&&getComputedStyle(e).visibility!=='hidden';
  if([...document.querySelectorAll('input[type="password"],input[autocomplete="one-time-code"]')].some(shown))
    return {code:'LOGIN'};
  const article=document.querySelector('article.md-preview-body');
  const root=article||(pms?null:document.body);
  const visible=(root||document.body)?.innerText?.trim();
  if(!visible)return null;
  if(visible.length<360&&/(?:请先登录|扫码登录|账号密码登录|登录已过期|请登录后|sign in to|login required)/i.test(visible))return {code:'LOGIN'};
  if(visible.length<360&&/(?:403 Forbidden|没有访问权限|无权访问|拒绝访问|暂无权限|文档不存在|文件已失效)/i.test(visible))return {code:'FORBIDDEN'};
  if(!shown(root))return null;
  const closed=[...root.querySelectorAll('details:not([open])')].filter(shown);
  if(closed.length){
    // Only native disclosure controls. No link clicks or custom action buttons.
    for(const d of closed){d.removeAttribute('name');d.open=true;}
    return null;
  }
  if(visible.length>250000)return {code:'UNREADABLE'};
  if(visible.length<40)return null;
  const tables=[...root.querySelectorAll('table')].filter(t=>shown(t)&&!t.parentElement?.closest('table'));
  let offset=0,text='',merged=0;
  for(const table of tables){
    const raw=table.innerText?.trim();
    if(!raw)continue;
    const start=visible.indexOf(raw,offset);
    if(start<0||table.rows.length>5000)return {code:'UNREADABLE'};
    // Preserve the grid. Never copy a single merged amount into multiple
    // apparent payment rows or shift all subsequent values to the left.
    const grid=[],rows=[...table.rows].filter(shown);
    let slots=0;
    for(const [r,row] of rows.entries()){
      const rowData=grid[r]??=[];
      let col=0;
      for(const cell of [...row.cells].filter(shown)){
        while(rowData[col]!==undefined)col++;
        const height=Math.min(cell.rowSpan||row.parentElement.rows.length-row.sectionRowIndex,rows.length-r);
        const width=cell.colSpan;
        if((slots+=height*width)>50000||col+width>512)return {code:'UNREADABLE'};
        const span=height>1||width>1;
        if(span)merged++;
        const label=cell.innerText.trim().replace(/\s*\n\s*/g,' / ').replace(/\|/g,'\\|');
        rowData[col]=label+(span?'〔合并 '+height+' 行 × '+width+' 列〕':'');
        for(let y=0;y<height;y++)for(let x=0;x<width;x++){
          if(x||y)(grid[r+y]??=[])[col+x]=y?'↑':'←';
        }
        col+=width;
      }
    }
    text+=visible.slice(offset,start)+grid.map(row=>'| '+row.join(' | ')+' |').join('\n');
    offset=start+raw.length;
  }
  text+=visible.slice(offset);
  // Drop navigational chrome and the changing view count so that reopening
  // the same document does not create a distinct task.
  const h1=[...root.querySelectorAll('h1')].find(shown)?.innerText.trim();
  if(!pms){
    const heading=h1?text.indexOf(h1):-1;
    if(heading>0&&heading<400&&/需求文档\s+产品原型/.test(text.slice(0,heading)))text=text.slice(heading);
    text=text.replace(/\n+浏览\s*\d+\s*次\s*$/u,'').trim();
  }
  if(!text||text.length>250000)return {code:'UNREADABLE'};
  return {text,tables:tables.length,merged,disclosures:root.querySelectorAll('details[open]').length};
}

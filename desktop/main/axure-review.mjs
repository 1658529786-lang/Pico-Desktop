// Coordinates are in the unscaled document's CSS pixels, relative to the content origin.
// Check the union by horizontal bands. Checking just the corners misses gaps between tiles.
const size=v=>Number.isSafeInteger(v)&&v>0&&v<=1000000;
const count=v=>Number.isSafeInteger(v)&&v>=0&&v<=10000;

export function coversCanvas({width,height,views}={}){
  if(!size(width)||!size(height)||!Array.isArray(views)||!views.length||views.length>256)return false;
  const ys=new Set([0,height]);
  const tiles=[];
  for(const rect of views){
    if(!Array.isArray(rect)||rect.length!==4)return false;
    const [x,y,w,h]=rect;
    if(!Number.isSafeInteger(x)||!Number.isSafeInteger(y)||x<0||y<0||!size(w)||!size(h)||
       x+w>width||y+h>height)return false;
    ys.add(y);ys.add(y+h);
    tiles.push({x,y,right:x+w,bottom:y+h});
  }
  tiles.sort((a,b)=>a.x-b.x);
  for(const y of ys){
    if(y===height)continue;
    let to=0;
    for(const tile of tiles){
      if(tile.y>y||tile.bottom<=y)continue;
      if(tile.x>to)return false;
      to=Math.max(to,tile.right);
    }
    if(to<width)return false;
  }
  return true;
}
// A player shell can scroll by one CSS pixel when its menu closes. This
// exception never applies to the drawing, an unread tile, a changed page,
// a zoom change, or an unverified/partial response.
function checkedPosition(value){
  if(value.restored===true&&value.position===undefined)return true;
  if(value.restored!=='outerRounding')return false;
  const p=value.position;
  const pair=a=>Array.isArray(a)&&a.length===2&&a.every(n=>Number.isFinite(n)&&n>=0&&n<=1e7);
  if(!p||p.samePage!==true||p.sameScale!==true||p.sameMode!==true||p.sameView!==true||p.stable!==true||
    !pair(p.outerBefore)||!pair(p.outerAfter)||!Array.isArray(p.innerBefore)||!Array.isArray(p.innerAfter)||
    !p.innerBefore.length||p.innerBefore.length>32||p.innerBefore.length!==p.innerAfter.length||
    !p.innerBefore.every((a,i)=>pair(a)&&pair(p.innerAfter[i])&&a.every((v,k)=>p.innerAfter[i][k]===v)))return false;
  const delta=p.outerBefore.reduce((s,v,k)=>s+Math.abs(v-p.outerAfter[k]),0);
  return delta>0&&delta<=1;
}
// DOM text need not be in a screenshot. Every bitmap or visual annotation
// still needs actual pixel coverage, measured in the same coordinate space.
// Only geometry and counts are retained. Never keep selectors or asset URLs.
function checkedElements(value){
  const {width,height,views,images,elements:e}=value;
  const invalid=()=>{throw Error('UNREADABLE');};
  const rect=a=>Array.isArray(a)&&a.length===4&&[a[0],a[1]].every(n=>Number.isSafeInteger(n)&&n>=0)&&
    size(a[2])&&size(a[3])&&a[0]+a[2]<=width&&a[1]+a[3]<=height;
  if(!e||e.complete!==true||!size(width)||!size(height)||!count(images)||
     !count(e.textBlocks)||!e.textBlocks||e.textBlocks!==e.readBlocks||
     !count(e.paragraphs)||e.paragraphs<e.textBlocks||!count(e.tables)||
     !Array.isArray(e.boxes)||e.boxes.length!==e.textBlocks||e.boxes.length>2048||
     !Array.isArray(e.figures)||e.figures.length!==images||images>512||
     !Array.isArray(views)||views.length>256||!Array.from(views).every(rect))invalid();
  const boxes=Array.from(e.boxes,b=>{
    if(!rect(b))invalid();
    return [...b];
  });
  const figures=Array.from(e.figures,f=>{
    if(!f||!['img','background','svg','canvas','graphic'].includes(f.kind)||!rect(f.rect)||
       f.loaded!==true||f.reviewed!==true)invalid();
    const natural=f.natural;
    if((natural!=null||f.kind==='img')&&(!Array.isArray(natural)||natural.length!==2||
       !size(natural[0])||!size(natural[1])))invalid();
    const [x,y,w,h]=f.rect,tiles=[];
    for(const [a,b,c,d] of views){
      const l=Math.max(x,a),t=Math.max(y,b),r=Math.min(x+w,a+c),s=Math.min(y+h,b+d);
      if(l<r&&t<s)tiles.push([l-x,t-y,r-l,s-t]);
    }
    if(!coversCanvas({width:w,height:h,views:tiles}))invalid();
    return {kind:f.kind,rect:[...f.rect],...(natural&&{natural:[...natural]}),loaded:true,reviewed:true};
  });
  return {complete:true,textBlocks:e.textBlocks,readBlocks:e.readBlocks,paragraphs:e.paragraphs,tables:e.tables,boxes,figures};
}

export function checkedCanvas(value){
  const elements=value&&Object.hasOwn(value,'elements')?checkedElements(value):undefined;
  if(!value||(!elements&&!coversCanvas(value))||!count(value.images)||value.images!==value.reviewed||
     value.legible!==true||!checkedPosition(value)||value.unresolved!==0||
     value.images>0&&(typeof value.notes!=='string'||!value.notes.trim()||value.notes.length>16000||
       /^(?:无|无图|略|已查看|已核对|同上|none|n\/a)$/iu.test(value.notes.trim())))
    throw Error('UNREADABLE');
  const {width,height,views,images,reviewed}=value;
  // Keep the existing downstream receipt schema. Only the desktop reader sees
  // raw coordinates. Report the verified residual separately from the verdict.
  const position=value.position;
  const shellShiftPx=position?position.outerBefore.reduce((s,v,k)=>s+Math.abs(v-position.outerAfter[k]),0):0;
  return {width,height,views,images,reviewed,legible:true,restored:true,unresolved:0,
    ...(elements&&{elements}),
    ...(shellShiftPx?{shellShiftPx}:{}),
    notes:images?value.notes.trim():''};
}

export const previousCanvasInstructions=[
  '记录原页、播放器缩放模式与比例、外层和每个内框的横纵位置。按原比例测量实际内容边界和内框视口，盘点全部业务截图、标记、图例及背景贴图，排除播放器装饰。正文、示例数据和配图说明分开。先核对当前比例的关键字与字段。',
  '有横向或纵向溢出时，若原比例少量相邻视口即可看全，直接对内框分区截图，边读边测，合并同一次可确定的操作和复核，每次调用避免循环轮询。优先不改变缩放、目录和外层。内容过大时用该原型内置 Zoom and Scale → Scale to Fit，在同一标签后台测量原型框内的实际覆盖。不要调整系统或浏览器窗口。适应后仍有裁切时再选较小的合适比例，比如 50%。注意居中偏移。外层整页截图未必覆盖 iframe 内的内容。',
  '用总览定位，回到可辨认的比例对小字、连线两端、页边和底部批注逐块复核。必要时在内框双向分区，邻块重叠，含四边与最后一块。逐张核对可见含义，检查图片是否已加载。不可只读 DOM 或从图例猜测规则，不输出个人信息。图文冲突单列。禁下整站、执行脚本或操作业务控件。',
  '无论是否成功都恢复原页比例、模式和内外层滚动位置，复核页面 id 与两个坐标。不能安全还原或用户正在编辑时，保留现场并报 partial。不得抢焦点、使用系统鼠标、键盘或剪贴板。',
  '只在外层播放器因舍入差至多 1 个 CSS 像素时，先在安全范围校正一次，稳定后如仍有误差，不反复开关菜单或改动目录。若选中页、比例、模式、可见内容和所有内框位置均与原先相同，且读完全部图文，允许返回 document，canvas.restored 填字符串 outerRounding，canvas.position 必须给出实际测量的 outerBefore、outerAfter（各为 [x,y]）、innerBefore、innerAfter（各为每层 [x,y] 的数组）以及 samePage、sameScale、sameMode、sameView、stable 五项布尔值。仅外层绝对偏差之和不超过 1 才适用。精确恢复时 restored 为 true，省略 position。其他异常仍须 partial。',
  '成功回执增加 canvas 对象。width、height 是原始整幅画布宽高。views 是实际看过的矩形数组，每项为 [左,上,宽,高]，原始 CSS 像素整数，按内容原点换算后裁到边界。已看全可用一个全幅矩形。images 和 reviewed 是贴图总数及逐张核对数，notes 记录布局、字段位置、标注和图文差异。legible、restored 为是否可辨、已还原。unresolved 为遗漏或不可辨区域数。未看全、图片未加载或计数不明须返回 partial，禁止虚构覆盖。'
];

// Cropping a frame with a full-page capture can change Chromium's scrollbar
// and viewport geometry. Keep the original tab in place and measure tiles
// from ordinary viewport captures only. Old queued recipes must still match.
export const canvasInstructions=[
  '只在原授权窗口中读取。原标签已选中、正在使用、含草稿、无法证明空闲或位置无法安全恢复时，保留原页原样，不动它的视口。先找同一选中页的空闲后台标签。没有才在同一窗口的空闲后台标签打开本单完整原链接，绝不切前台或另开窗口。不可在选中的原标签上滚动、截图、调缩放或刷新。只清理能确认本轮新建、无人接管且无待办的临时标签。',
  previousCanvasInstructions[0],
  '使用普通可见视口截图，不用 clip、fullPage、元素长截图或改变浏览器尺寸。图像按实际可见的内容区域核对，不能仅以 DOM 尺寸认定已看全。有溢出时按原比例在空闲后台内框少量重叠分区，首尾对齐，直接读取实际滚动位置，优先在同一次工具调用中确认图片加载、测量、依次取图和回位。工具允许时使用 finally 回原位，失败时先复核原坐标和可见范围，避免盲目重试。内容特别大时只在专用空闲后台标签用播放器自带的 Scale to Fit 定位，难辨处按原比例复核。',
  ...previousCanvasInstructions.slice(2)
];

// Use text and geometry from the rendered page first. Pixel review is a
// separate source of evidence limited to pictures and visual annotations.
export const elementInstructions=[
  canvasInstructions[0],
  '首选直接分析实际渲染的页面元素。用已授权扩展的公开只读 DOM 能力，定位所选页面内容框（如 frameLocator 对应的 mainFrame 和 #base）。同次读取原始画布边界、缩放比例、滚动位置、可见文本块及非空段落、真实表格、标注及全部业务图片。统计渲染元素时包含已排版且仅在视口之外的内容，排除隐藏节点、未选面板、播放器和装饰。按段落、相邻行和几何位置还原原文，不按 DOM 顺序串错列。示例值和需求分开。不用截图识别已有文字，不下载页面或资源。',
  '先核对贴图的加载、原始像素尺寸和渲染范围，单独识别背景图、嵌入截图、定位标记和需从像素判断的图形。没有真实表格元素时不能把背景图当表格。仅对图片、连线和有视觉含义的区域补看图像，一次普通视口已能读清就不要重复。纯文字区不为截图滚动或缩放。保留原页及内外层位置。',
  canvasInstructions[2],
  ...previousCanvasInstructions.slice(3,5),
  '优先返回 canvas={width,height,views,images,reviewed,notes,legible,restored,unresolved,elements}。width、height 为原始内容宽高。views 只填实际看过的画面范围，允许只覆盖所有图片及图形，纯元素页填 []。images 为需看图的总数，reviewed 是实看数，notes 写图层、示例与位置或图文差异，legible 与 restored 表示可辨及还原，unresolved 是遗漏数。所有矩形均是相对原始画布左上的整数 [x,y,w,h]，扣除播放器缩放、还原内部滚动偏移并裁至画布边界。',
  'elements={complete:true,textBlocks,readBlocks,paragraphs,tables,boxes,figures}。textBlocks 是可见文字块数，readBlocks 为逐块实读数，paragraphs 为非空段落总数（无段落的独立文本按一段），tables 只算真实表格。boxes 是逐个实读文字块的矩形数组。figures 与 images 一一对应，逐项填 {kind:"img",rect:[x,y,w,h],natural:[原生宽,原生高],loaded:true,reviewed:true}，其余种类可用 background、svg、canvas 或 graphic，没有原始像素时仅非 img 可省略 natural。禁止传出图片地址和元素标识。文字全部实读且配图全部核验才算完整。',
  '仅当无法取得可信的元素清单、纯图、特殊大型页面时，省略 elements，改用原比例重叠分区核对完整画布所有区域，views 必须覆盖全幅。不可把元素边界当作已读图像或填充未查看的区域。缺图、未加载、裁切、布局不明或不能安全还原均须 partial。'
];


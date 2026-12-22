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
     value.legible!==true||value.restored!==true||value.unresolved!==0||
     value.images>0&&(typeof value.notes!=='string'||!value.notes.trim()||value.notes.length>16000||
       /^(?:无|无图|略|已查看|已核对|同上|none|n\/a)$/iu.test(value.notes.trim())))
    throw Error('UNREADABLE');
  const {width,height,views,images,reviewed}=value;
  return {width,height,views,images,reviewed,legible:true,restored:true,unresolved:0,
    ...(elements&&{elements}),
    notes:images?value.notes.trim():''};
}

export const canvasInstructions=[
  '记录原页、播放器缩放模式与比例、外层和每个内框的横纵位置。按原比例测量实际内容边界和内框视口，盘点全部业务截图、标记、图例及背景贴图，排除播放器装饰。正文、示例数据和配图说明分开。先核对当前比例的关键字与字段。',
  '有横向或纵向溢出时，优先用该原型内置 Zoom and Scale → Scale to Fit，在同一标签后台测量原型框内的实际覆盖。不要调整系统或浏览器窗口。适应后仍有裁切时再选较小的合适比例，比如 50%。注意居中偏移。外层整页截图未必覆盖 iframe 内的内容。',
  '用总览定位，回到可辨认的比例对小字、连线两端、页边和底部批注逐块复核。必要时在内框双向分区，邻块重叠，含四边与最后一块。逐张核对可见含义，检查图片是否已加载。不可只读 DOM 或从图例猜测规则，不输出个人信息。图文冲突单列。禁下整站、执行脚本或操作业务控件。',
  '无论是否成功都恢复原页比例、模式和内外层滚动位置，复核页面 id 与两个坐标。不能安全还原或用户正在编辑时，保留现场并报 partial。不得抢焦点、使用系统鼠标、键盘或剪贴板。',
  '成功回执增加 canvas 对象。width、height 是原始整幅画布宽高。views 是实际看过的矩形数组，每项为 [左,上,宽,高]，原始 CSS 像素整数，按内容原点换算后裁到边界。已看全可用一个全幅矩形。images 和 reviewed 是贴图总数及逐张核对数，notes 记录布局、字段位置、标注和图文差异。legible、restored 为是否可辨、已还原。unresolved 为遗漏或不可辨区域数。未看全、图片未加载或计数不明须返回 partial，禁止虚构覆盖。'
];

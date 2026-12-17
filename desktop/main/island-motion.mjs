// Coordinates are all Electron device-independent pixels. A uniform scale
// and a rounded crop keep the workbench readable as it approaches the HUD.
const clamp=x=>Math.max(0,Math.min(1,x));
const mix=(a,b,t)=>a+(b-a)*t;
const fmt=n=>Math.round(n*10000)/10000;
const valid=r=>r&&['x','y','width','height'].every(k=>Number.isFinite(r[k]))&&r.width>8&&r.height>8;
export function flightPlan(source,island,out=false){
  if(!valid(source)||!valid(island))return;
  const target={x:island.x+4,y:island.y+4,width:island.width-8,height:island.height-8};
  const {width:w,height:h}=source;
  const k=target.width/w;
  if(k>=1||target.height>h*k)return;
  const margin=12;
  const x=Math.floor(Math.min(source.x,target.x))-margin,y=Math.floor(Math.min(source.y,target.y))-margin;
  const width=Math.ceil(Math.max(source.x+w,target.x+target.width))-x+margin;
  const height=Math.ceil(Math.max(source.y+h,target.y+target.height))-y+margin;
  // Avoid giant transparent windows across disconnected monitors.
  if(width>8192||height>8192||width*height>16e6)return;
  const ax=source.x-x+w/2,ay=source.y-y+h/2;
  const bx=target.x-x+target.width/2,by=target.y-y+target.height/2;
  const frames=[];
  for(let i=0;i<=40;i++){
    const t=i/40;
    const p=out?(1-t)**2.55:1-(1-t)**2.12;
    const scale=Math.pow(k,p);
    const arc=Math.sin(Math.PI*p);
    const left=mix(ax,bx,p)-scale*w/2,top=mix(ay,by,p)+.095*(by-ay)*arc-scale*h/2;
    const crop=clamp((p-.3)/.7);
    const inset=fmt((h-target.height/k)*crop*crop*.5);
    const radius=fmt(mix(8,target.height/k/2,p));
    frames.push({offset:t,transform:'translate3d('+fmt(left)+'px,'+fmt(top)+'px,0) scale('+fmt(scale)+')',
      clipPath:'inset('+inset+'px 0px round '+radius+'px)',opacity:fmt(1-clamp((p-.84)/.16))});
  }
  return {bounds:{x,y,width,height},width:w,height:h,frames,duration:out?370:340};
}

const blank='data:text/html;charset=utf-8,'+encodeURIComponent(
  '<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" '+
  'content="default-src &#39;none&#39;; img-src blob:; style-src &#39;unsafe-inline&#39;"></head>'+
  '<body style="margin:0;overflow:hidden;background:transparent"></body></html>');
const alive=w=>w&&!w.isDestroyed()&&!w.webContents.isDestroyed();
const after=(ms,f)=>{const timer=setTimeout(f,ms);timer.unref?.();return timer;};

// A non-activating, click-through surface, separate from the HUD. It is
// allowed to display one in-memory workbench frame and has no app bridge.
export class IslandMotion {
  constructor({BrowserWindow,preload,ipcMain}){
    this.BrowserWindow=BrowserWindow;
    this.preload=preload;
    this.sequence=0;
    ipcMain.on('pico-motion',(e,op,id)=>{
      const current=this.current;
      if(!current||current.id!==id||!alive(this.layer)||e.sender!==this.layer.webContents||
        e.senderFrame!==e.sender.mainFrame)return;
      try{
        if(op==='prepared'&&!current.started){
          clearTimeout(current.guard);
          current.started=true;
          current.guard=after(1100,()=>this.finish(current));
          this.layer.showInactive();
          this.layer.webContents.send('motion-play',id);
          current.apply();
        }else if(op==='done'||op==='failed')this.finish(current);
      }catch{this.finish(current);}
    });
  }
  warm(){
    if(alive(this.layer))return this.loaded;
    clearTimeout(this.retire);
    const win=this.layer=new this.BrowserWindow({title:'Pico Motion',width:8,height:8,show:false,
      transparent:true,backgroundColor:'#00000000',frame:false,hasShadow:false,focusable:false,
      resizable:false,maximizable:false,minimizable:false,fullscreenable:false,skipTaskbar:true,
      thickFrame:false,alwaysOnTop:true,webPreferences:{preload:this.preload,contextIsolation:true,
        nodeIntegration:false,sandbox:true,webSecurity:true,webviewTag:false,backgroundThrottling:false}});
    win.setIgnoreMouseEvents(true);
    win.webContents.setWindowOpenHandler(()=>({action:'deny'}));
    win.webContents.on('will-navigate',e=>e.preventDefault());
    win.webContents.on('will-attach-webview',e=>e.preventDefault());
    win.webContents.once('render-process-gone',()=>{if(this.layer===win)this.destroy();});
    win.once('closed',()=>{if(this.layer===win){this.layer=null;this.finish(this.current);}});
    this.loaded=win.loadURL(blank).then(()=>true,()=>false);
    this.retire=after(45000,()=>{if(!this.current)this.destroy();});
    return this.loaded;
  }
  finish(current,cancel=false){
    if(!current||current!==this.current)return;
    clearTimeout(current.guard);
    this.current=null;
    if(alive(this.layer)){
      this.layer.hide();
      this.layer.webContents.send('motion-reset',current.id);
    }
    try{
      if(!current.started&&!cancel)current.apply();
    }finally{
      if(alive(current.main))current.main.setOpacity(1);
    }
    clearTimeout(this.retire);
    this.retire=after(25000,()=>this.destroy());
  }
  destroy(){
    this.finish(this.current);
    clearTimeout(this.retire);
    if(alive(this.layer))this.layer.destroy();
    this.layer=null;
    this.forget();
  }
  forget(){
    clearTimeout(this.expiry);
    this.saved=null;
  }
  cancel(){this.finish(this.current,true);}
  run({main,source,target,out,apply}){
    if(this.current?.out===out)return;
    this.cancel();
    const plan=flightPlan(source,target,out);
    if(!plan)return apply();
    const id=++this.sequence;
    const current=this.current={id,main,out,started:false,apply:()=>{
      if(!alive(main))return;
      if(current.started)main.setOpacity(0);
      apply();
    }};
    current.guard=after(850,()=>this.finish(current));
    void this.prepare(current,plan).catch(()=>this.finish(current));
  }
  async prepare(current,plan){
    const {id,main,out}=current;
    const cached=out&&this.saved;
    const shot=cached||main.webContents.capturePage(undefined,{stayHidden:true,stayAwake:true}).then(
      image=>image.isEmpty()?null:image.toJPEG(93));
    const [loaded,pixels]=await Promise.all([this.warm(),shot]);
    if(current!==this.current)return;
    if(!loaded||!alive(this.layer)||!alive(main)||!pixels?.length)return this.finish(current);
    this.forget();
    if(!out){
      this.saved=pixels;
      this.expiry=after(60000,()=>this.forget());
    }
    this.layer.setBounds(plan.bounds,false);
    this.layer.webContents.send('motion-prepare',{id,pixels,...plan});
  }
}

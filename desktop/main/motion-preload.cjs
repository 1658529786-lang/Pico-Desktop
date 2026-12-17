const {ipcRenderer}=require('electron');
let active;
function clear(){
  const item=active;
  active=null;
  if(!item)return;
  item.animation?.cancel();
  item.image.remove();
  item.image.removeAttribute('src');
  URL.revokeObjectURL(item.url);
}
ipcRenderer.on('motion-reset',(_e,id)=>{
  if(id===active?.id)clear();
});
ipcRenderer.on('motion-prepare',async(_e,{id,width,height,duration,frames,pixels})=>{
  clear();
  try{
    const image=new Image();
    const url=URL.createObjectURL(new Blob([pixels],{type:'image/jpeg'}));
    const item=active={id,image,url};
    image.style.cssText='position:absolute;left:0;top:0;transform-origin:0 0;display:block;will-change:transform,opacity,clip-path;';
    image.width=width;image.height=height;
    image.src=url;
    await image.decode();
    if(active!==item)return;
    document.body.replaceChildren(image);
    const animation=item.animation=image.animate(frames,{duration,fill:'both'});
    animation.pause();animation.currentTime=0;
    await animation.ready;
    if(active===item)ipcRenderer.send('pico-motion','prepared',id);
  }catch{ipcRenderer.send('pico-motion','failed',id);}
});
ipcRenderer.on('motion-play',(_e,id)=>{
  const item=active;
  if(id!==item?.id||!item.animation)return;
  item.animation.play();
  item.animation.finished.then(()=>{
    if(active===item)ipcRenderer.send('pico-motion','done',id);
  },()=>{if(active===item)ipcRenderer.send('pico-motion','failed',id);});
});

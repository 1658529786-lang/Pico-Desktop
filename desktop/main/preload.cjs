const {contextBridge,ipcRenderer,webUtils}=require('electron');
contextBridge.exposeInMainWorld('qa',{
  async files(list) {
    if(!Array.isArray(list)||list.length>12)throw Error('一次最多添加 12 份材料。');
    const entries=[];
    for(const file of list){
      const path=webUtils.getPathForFile(file);
      if(path)entries.push({path});
      else if(file.type==='image/png'&&file.size<=64*1024*1024)entries.push({bytes:new Uint8Array(await file.arrayBuffer())});
      else throw Error('请直接选择本机文档或粘贴截图。');
    }
    return ipcRenderer.invoke('qa:materials',entries);
  },
  async request(name,payload) {
    const result=await ipcRenderer.invoke('qa:request',name,payload);
    if(!result.ok)throw new Error(result.error);
    return result.value;
  },
  window(op,payload){ipcRenderer.send('qa:window',op,payload);},
  on(name,cb) {
    if(!['state','wide','navigate','max','island'].includes(name))throw new Error('Unknown subscription');
    const handle=(_e,value)=>cb(value);
    ipcRenderer.on('qa:'+name,handle);
    return ()=>ipcRenderer.removeListener('qa:'+name,handle);
  }
});

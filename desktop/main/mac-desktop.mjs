import {lstat} from 'node:fs/promises';
import {extname,isAbsolute} from 'node:path';
import {addMaterials,fileFilters,selection} from './materials.mjs';
import {actionItems} from '../shared/attention.mjs';

export const nativeWindow={frame:true,titleBarStyle:'hiddenInset',trafficLightPosition:{x:17,y:15},
  fullscreenable:true,acceptFirstMouse:false};
const pages=[['overview','运行概览'],['tasks','任务中心'],['system','设备与进程'],['agents','Pico HUD'],
  ['cases','用例库'],['tools','项目工具'],['git','代码仓库'],['team','团队知识库']];
const sep={type:'separator'};
export function macMenu({open,choose,quit,close,minimize,toggle,full,configured,overlay}){
  const item=(label,accelerator,page,more={})=>({label,accelerator,enabled:configured,click:()=>open({page,...more})});
  return [
    {label:'Pico',submenu:[{role:'about',label:'关于 Pico'},item('软件更新…',undefined,'settings',{tab:'updates'}),sep,
      item('偏好设置…','Command+,','settings'),sep,{role:'services',label:'服务'},sep,
      {role:'hide',label:'隐藏 Pico'},{role:'hideOthers',label:'隐藏其他应用'},{role:'unhide',label:'显示全部'},sep,
      {label:'退出 Pico',accelerator:'Command+Q',click:quit}]},
    {label:'文件',submenu:[item('新建提测…','Command+N','intake'),
      {label:'添加需求文档…',accelerator:'Command+O',enabled:configured,click:choose},sep,
      {label:'关闭窗口',accelerator:'Command+W',click:close}]},
    {label:'编辑',submenu:[{role:'undo',label:'撤销'},{role:'redo',label:'重做'},sep,{role:'cut',label:'剪切'},
      {role:'copy',label:'拷贝'},{role:'paste',label:'粘贴'},{role:'pasteAndMatchStyle',label:'粘贴并匹配样式'},
      {role:'selectAll',label:'全选'},sep,{role:'startSpeaking'},{role:'stopSpeaking'}]},
    {label:'显示',submenu:[item('快速查找…','Command+K','palette'),item('刷新数据','Command+R','refresh'),sep,
      {label:'显示灵动岛',accelerator:'Command+Shift+I',type:'checkbox',enabled:configured,checked:overlay,click:toggle},sep,
      {label:'切换全屏',accelerator:'Control+Command+F',click:full}]},
    {label:'前往',submenu:pages.map(([page,label],i)=>item(label,'Command+'+(i+1),page))
      .concat([sep,item('Codex 会话','Command+9','conversations')])},
    {label:'窗口',role:'windowMenu',submenu:[{label:'最小化',accelerator:'Command+M',click:minimize},{role:'zoom',label:'缩放'},
      sep,{role:'front',label:'前置所有窗口'}]},
    {label:'帮助',role:'help',submenu:[{label:'Pico 使用指南',accelerator:'Command+Shift+/',click:()=>open({page:'guide'})}]}
  ];
}

export function dockState(state){
  const ids=new Set(actionItems(state).map(t=>t.taskId||t.jobId));
  const count=ids.size;
  return {badge:count?count>99?'99+':String(count):'',configured:!!state.config};
}
export function dockMenu({configured,badge},open,choose){
  return [
    {label:'新建提测…',enabled:configured,click:()=>open({page:'intake'})},
    {label:'添加需求文档…',enabled:configured,click:choose},
    sep,{label:'任务中心',enabled:configured,click:()=>open({page:'tasks'})},
    ...(badge?[{label:'需处理 · '+badge,click:()=>open({page:'tasks',filter:'needs'})}]:[]),
    {label:'设备与进程',enabled:configured,click:()=>open({page:'system'})}
  ];
}

// Finder can launch the process before Electron is ready. Only hold paths in
// memory. The renderer receives a count and later opaque attachment IDs.
export class FinderInbox{
  constructor(){this.paths=new Set();this.revision=0;}
  get size(){return this.paths.size;}
  enqueue(paths){
    const next=new Set([...this.paths,...paths]);
    if(next.size>12)throw Error('每次最多添加 12 份材料，已保留之前的选择。');
    if(paths.some(p=>typeof p!=='string'||!isAbsolute(p)||!fileFilters[0].extensions.includes(extname(p).slice(1).toLowerCase())))
      throw Error('请使用支持的需求文档、图片或表格。');
    if(next.size!==this.paths.size)this.revision++;
    this.paths=next;
  }
  async consume(store,ids,valid){
    if(this.reading)throw Error('正在添加需求材料。');
    this.reading=true;
    const group=[...this.paths];
    try{
      if(!group.length)return [];
      const old=selection(store,ids);
      const tmp=new Map();
      const rows=await addMaterials(tmp,group.map(path=>({path})));
      if(!valid())throw Error('工作区已更改，请重新添加材料。');
      const added=rows.filter(r=>!old.some(item=>item.path===tmp.get(r.id).path));
      if(store.size+added.length>100)throw Error('待提交附件过多，请先移除一些附件。');
      selection(new Map([...store,...tmp]),[...ids,...added.map(r=>r.id)]);
      for(const row of added)store.set(row.id,tmp.get(row.id));
      return added;
    }finally{for(const path of group)this.paths.delete(path);this.reading=false;}
  }
}
export async function previewMaterial(win,store,id){
  const item=store.get(id);
  if(!item?.path||!isAbsolute(item.path)||!fileFilters[0].extensions.includes(item.ext.slice(1)))throw Error('此附件无法快速预览。');
  const file=await lstat(item.path).catch(()=>null);
  if(!file?.isFile()||file.ino!==item.ino||file.mtimeMs!==item.mtime||file.size!==item.size||store.get(id)!==item)
    throw Error('附件已移动或内容有变化，请重新选择。');
  win.previewFile(item.path,item.name);
  return true;
}

import {lstatSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {atomic,readJson} from './config.mjs';
import {isVersion,newer} from './release.mjs';
import {toastOptions} from './notifications.mjs';

export const picoAppId='io.pico.qa.desktop';
const toastId='{660EDB1E-96F0-49E6-B42B-484D32419458}';

// NSIS creates the link. Repair existing installs too, without claiming a
// different application's shortcut or recreating one the user removed.
export function registerUpdateShortcut(shell,programs,executable) {
  const link=join(programs,'Pico.lnk');
  try{
    const st=lstatSync(link);
    if(!st.isFile()||st.nlink!==1)return false;
    const entry=shell.readShortcutLink(link);
    if(!entry.target||resolve(entry.target).toLowerCase()!==resolve(executable).toLowerCase())return false;
    if(entry.appUserModelId===picoAppId&&entry.toastActivatorClsid?.toUpperCase()===toastId)return true;
    return shell.writeShortcutLink(link,'update',{target:entry.target,appUserModelId:picoAppId,toastActivatorClsid:toastId});
  }catch{return false;}
}

// One receipt per Windows profile. Moving a workspace or the updates directory
// should not make the same release appear as a new notification.
export async function updateAlerts({home,Notification,icon,open}) {
  const file=join(home,'update-notice.json');
  const saved=await readJson(file).catch(()=>null);
  let last=isVersion(saved?.version)?saved.version:'',current;
  return version=>{
    if(!isVersion(version)||(last&&!newer(version,last)))return;
    try{
      if(!Notification.isSupported())return;
      const toast=new Notification(toastOptions({title:'Pico '+version+' 已发布',body:'点击查看更新进度。重启安装前会先请你确认。',
        button:'查看更新',icon,id:'pico-update'}));
      last=version;
      const previous=current;
      current=toast;
      let recorded=false;
      const remember=()=>{
        if(recorded||version!==last)return;
        recorded=true;
        void atomic(file,JSON.stringify({version})).catch(()=>{});
      };
      toast.once('show',remember);
      const view=()=>{remember();open();};
      toast.once('click',view);
      toast.once('action',view);
      // No receipt on delivery failure. The title bar remains available, and
      // the next launch may try again if Windows now accepts notifications.
      toast.once('failed',()=>{if(current===toast)current=null;});
      previous?.close();
      toast.show();
    }catch{/* A notification error must never interrupt the updater. */}
  };
}

import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

const base='io.appium.uiautomator2.server';
const apks='appium-uiautomator2-server/apks/';
export const helpers=[
  {id:'io.appium.settings',phase:'settings',label:'Appium Settings',version:203,apk:'io.appium.settings/apks/settings_apk-debug.apk',sha:'0f8de773243d45d2ecd05613e4fcce526d674738b1979212cd2cf5e5fe83f871'},
  {id:base,phase:'server',label:'UiAutomator2 Server',version:285,apk:apks+'appium-uiautomator2-server-v10.7.6.apk',sha:'b0dea678506e4a1d98bd003a3c8842ae2ff119e3d17f63c9d657c2d61d9f198d'},
  {id:base+'.test',phase:'runner',label:'UiAutomator2 Server Test',version:null,apk:apks+'appium-uiautomator2-server-debug-androidTest.apk',sha:'f18ce4e6fc9ca7606875bca4f9739b2e1d3f0bf3544c432e071ff2d24f43ed31'},
];
const adapter='appium-uiautomator2-driver/node_modules';
const fail=(code,message)=>Object.assign(new Error(message),{code:'ANDROID_'+code});
export async function verifiedApks(modules) {
  return Promise.all(helpers.map(async spec=>{
    const path=join(modules,adapter,spec.apk);
    const bytes=await readFile(path).catch(()=>null);
    if(!bytes||createHash('sha256').update(bytes).digest('hex')!==spec.sha)
      throw fail('HELPER_FILE',spec.label+' 随包文件缺失或已变化，请修复 Pico 后重试。');
    return {...spec,path};
  }));
}
// The stock Appium installer can remove a partially installed pair and
// starts both installers at once. OEM confirmation screens need one prompt
// at a time. Never uninstall either APK, and resume from the missing step.
export async function prepareHelpers({apks,read,install,instrumentation,onPhase=()=>{}}){
  const report=[];
  for(const item of apks){
    const installed=await read(item);
    if(installed===undefined)throw fail('HELPER_QUERY','无法核对 '+item.label+' 的安装状态。本次没有替换组件，请解锁后重试。');
    const missing=installed===null;
    if(!missing&&item.version!=null&&installed>item.version)
      throw fail('HELPER_NEWER',item.label+' 版本比随包版本高，已保留。请先核对其他测试工具的版本。');
    if(missing||(item.version!=null&&installed<item.version)){
      onPhase(item.phase);
      let problem;
      try{await install(item,!missing);}catch(error){problem=error;}
      const after=await read(item);
      if(after==null||item.version!=null&&after!==item.version){
        if(problem)throw problem;
        throw fail('HELPER_PENDING',item.label+' 尚未完成安装，请在手机上确认。本次已安装的组件将保留。');
      }
      report.push({id:item.id,state:missing?'installed':'updated'});
    }else report.push({id:item.id,state:'reused'});
  }
  if(!await instrumentation())throw fail('HELPER_RUNNER','UiAutomator2 测试入口未注册。已保留现有组件，请检查该手机的安装限制。');
  return report;
}
export async function androidHelpers({modules,adb,install,onPhase}){
  const apks=await verifiedApks(modules);
  async function read(item){
    const list=await adb('shell','pm','list','packages','--user','current','io.appium');
    if(/Exception|Error:|Permission Denial|not found/i.test(list))return undefined;
    const details=await adb('shell','dumpsys','package',item.id);
    if(!list.split(/\r?\n/).includes('package:'+item.id)){
      if(/Unable to find package|Unknown package|not found/i.test(details)||!details.trim())return null;
      return undefined;
    }
    const code=details.match(/\bversionCode=(\d+)/)?.[1];
    return code!=null?Number(code):undefined;
  }
  const instrumentation=async()=>{
    const list=await adb('shell','pm','list','instrumentation');
    return /^instrumentation:io\.appium\.uiautomator2\.server\.test\/androidx\.test\.runner\.AndroidJUnitRunner\s+\(target=io\.appium\.uiautomator2\.server\)\s*$/mi.test(list);
  };
  return prepareHelpers({apks,read,install,instrumentation,onPhase});
}

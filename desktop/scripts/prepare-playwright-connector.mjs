// Build-time transform for a dedicated copy of Playwright MCP. The CLI only
// writes a new output file, never a browser profile or an installed package.
import {createHash} from 'node:crypto';
import {readFile,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {Script} from 'node:vm';

const original='8ab799ac0ba705f270235ac5920f83962e20877e9a148727b0de34969e1e567f';
const fallback='85c44e37c589b41b23d42582834e77ebe906f347adc3dbaf131d21c744b4d963';
const begin='  async _checkElementIsStable(node) {';
const end='  _createAriaRefEngine() {';
const once=(text,needle)=>{
  const index=text.indexOf(needle);
  if(index<0||text.indexOf(needle,index+1)!==-1)throw Error('Unexpected Playwright source structure');
  return index;
};

// Keep the original retargeting, animation-frame, geometry and counter checks.
// Only use the synchronous baseline for a hidden document where the fallback
// timer wins. On a real frame or a transition back to visible, start normally.
const scheduler=`    const b = this.utils.builtins, doc = this.document;
    let primed = false;
    if (this._stableRafCount === 1 && doc.visibilityState === "hidden") {
      const first = check();
      if (first !== continuePolling)
        return first;
      primed = true;
    }
    const resetPrime = () => {
      if (!primed) return;
      lastRect = void 0;
      lastTime = 0;
      primed = false;
    };
    const schedule = () => {
      let frame, timer, done = false;
      const disarm = () => {
        if (timer !== void 0) b.clearTimeout(timer);
        timer = void 0;
      };
      const dispose = () => {
        done = true;
        disarm();
        if (frame !== void 0) b.cancelAnimationFrame(frame);
        doc.removeEventListener("visibilitychange", visibility);
        this.window.removeEventListener("pagehide", cancel);
      };
      const cancel = () => {
        if (done) return;
        dispose();
        fulfill("error:notconnected");
      };
      const fail = (error) => {
        if (done) return;
        dispose();
        reject(error);
      };
      const sample = (fromTimer) => {
        if (done) return;
        dispose();
        try {
          if (primed && (fromTimer !== true || doc.visibilityState !== "hidden" ||
              b.performance.now() - lastTime < 250)) resetPrime();
          primed = false;
          const success = check();
          if (success === continuePolling) schedule();
          else fulfill(success);
        } catch (e) {
          reject(e);
        }
      };
      const visibility = () => {
        if (done) return;
        try {
          disarm();
          if (doc.visibilityState !== "hidden") {
            resetPrime();
            return;
          }
          const id = b.setTimeout(() => {
            if (done || timer !== id) return;
            timer = void 0;
            try {
              if (doc.visibilityState === "hidden") sample(true);
              else resetPrime();
            } catch (e) {
              fail(e);
            }
          }, 250);
          timer = id;
        } catch (e) {
          fail(e);
        }
      };
      try {
        doc.addEventListener("visibilitychange", visibility);
        this.window.addEventListener("pagehide", cancel);
        frame = b.requestAnimationFrame(sample);
        visibility();
      } catch (e) {
        fail(e);
      }
    };
    schedule();`;

export function prepareStability(input){
  const i=once(input,begin), j=once(input,end);
  if(j<=i)throw Error('Unexpected Playwright source order');
  const embedded=input.slice(i,j);
  const hash=createHash('sha256').update(embedded).digest('hex');
  if(hash!==original&&hash!==fallback)throw Error('Unsupported or already patched Playwright stability routine');
  let method=embedded.replaceAll('\\n','\n');
  const start=once(method,hash===original?'    const raf = () => {':'    const b = this.utils.builtins, doc = this.document;');
  const finish=once(method,'    return result;');
  if(finish<=start)throw Error('Unexpected Playwright stability layout');
  method=method.slice(0,start)+scheduler+'\n'+method.slice(finish);
  if(hash===original)method=method.replace('if (!element)\n        return "error:notconnected";','if (!element || !element.isConnected)\n        return "error:notconnected";');
  if(!method.includes('!element.isConnected')||/[\\'\r]/.test(method))throw Error('Invalid injected source');
  return input.slice(0,i)+method.replaceAll('\n','\\n')+input.slice(j);
}

// Track only *pre-input* hit tests for one Playwright pointer operation.
// A slow loading spinner retains the normal action timeout. Stop on a
// persistent modal obstruction and let the caller inspect the original page.
// Never dispatch an input, remove a mask, set force, or repeat a click here.
export function modalBlocker(args,action,options){
  if(!Array.isArray(args)||!['click','hover'].includes(action)||options.force||options.trial||
     !['--extension','--background','--resume-session','--session-name'].every(a=>args.includes(a))||
     !/^Pico-[0-9a-f]{16}$/i.test(args[args.indexOf('--session-name')+1]||''))return;
  let previous='',first,prior=-1,repeats=0,started=false;
  return (description,attempt,now)=>{
    if(started)return false;
    if(attempt===-1){started=true;previous='';return false;}
    // Open, dismissible dialogs can use a portal with no mask class. Playwright
    // may truncate the final class. Keep all three markers on the same element.
    const layer=typeof description==='string'&&description.includes('data-dismissable-layer')&&
      description.match(/<[a-z][^<>]*/gi)?.some(tag=>
        /\srole="(?:alert)?dialog"(?=\s|$)/.test(tag)&&/\sdata-state="open"(?=\s|$)/.test(tag)&&
        /\sdata-dismissable-layer(?:=""|="true")?(?=\s|$)/.test(tag)&&
        !/\saria-hidden="true"|\saria-modal="false"/.test(tag));
    if(typeof description!=='string'||(!layer&&!/(\b(?:modal|drawer|dialog|popup)[-_ ]{1,2}(?:mask|wrap(?:per)?|backdrop|overlay)\b|\bv-modal\b)/i.test(description))||
       /loading|progressbar|spin-spinning|aria-busy/i.test(description)){
      previous='';return false;
    }
    if(description!==previous||attempt!==prior+1||now<first){
      previous=description;first=now;repeats=0;
    }
    prior=attempt;
    return ++repeats>=3&&now-first>=1800;
  };
}
export function prepareObstruction(input){
  const i=once(input,'      async _retryPointerAction(progress2, action, options, frameVisible) {');
  const j=input.indexOf('      async hover(',i);
  const method=input.slice(i,j);
  if(j<=i||createHash('sha256').update(method).digest('hex')!=='4c0fdfaa218a2f523c8d1b068861b740adb6df7b7b231bf48ae3635ca6c3a853')
    throw Error('Unexpected or already patched Playwright pointer routine');
  const factory=modalBlocker.toString().replaceAll('\r\n','\n');
  let edited=method.replace('        return await this._retryAction(progress2, action.name,',()=>
    '        const picoGate = ('+factory+')(typeof process === "object" ? process.argv : null, action.name, options);\n'+
    '        return await this._retryAction(progress2, action.name,');
  edited=edited.replace('this._performPointerAction(progress3, action, forceScrollOptions, options, frameVisible);',
    'this._performPointerAction(progress3, action, forceScrollOptions, options, frameVisible, picoGate, retry2);');
  edited=edited.replace('async _performPointerAction(progress2, action, forceScrollOptions, options, frameVisible) {',
    'async _performPointerAction(progress2, action, forceScrollOptions, options, frameVisible, picoGate, picoAttempt) {');
  const check=field=>'if ('+(field==='error'?'':'frameCheckResult.hitTargetDescription && ')+'picoGate?.('+field+', picoAttempt, Date.now()))\n'+
    '              throw new NonRecoverableDOMError("PICO_PAGE_COVERED: 同一弹窗连续遮挡目标。先检查当前可见弹层和操作结果，恢复原页后再继续。勿穿透遮罩或重复提交。");';
  edited=edited.replace('          if (frameCheckResult === "error:notconnected" || "hitTargetDescription" in frameCheckResult)',
    '          '+check('frameCheckResult.hitTargetDescription')+'\n          if (frameCheckResult === "error:notconnected" || "hitTargetDescription" in frameCheckResult)');
  edited=edited.replace('            return { hitTargetDescription: error };',
    '            '+check('error')+'\n            return { hitTargetDescription: error };');
  edited=edited.replace('          await action.perform(progress3, point);',
    '          picoGate?.("", -1, 0);\n          await action.perform(progress3, point);');
  if(!edited.includes('picoGate, retry2')||!edited.includes('picoGate, picoAttempt')||
     !edited.includes('picoGate?.("", -1, 0)')||edited.split('PICO_PAGE_COVERED').length!==3)throw Error('Incomplete Playwright pointer patch');
  return input.slice(0,i)+edited+input.slice(j);
}

export function prepareConnector(input){
  const updated=prepareObstruction(prepareStability(input));
  const declaration='async function resolveCLIConfigForMCP(cliOptions, env) {';
  const configStart=once(updated,declaration);
  const marker='  result2 = withExtensionURL(result2);';
  const at=updated.indexOf(marker,configStart);
  if(at<0||at>configStart+1800||!['const envOverrides = configFromEnv(env);','const cliOverrides = configFromCLIOptions(cliOptions);',
      'const configFile = cliOverrides.configFile ?? envOverrides.configFile;','let result2 = defaultConfig;'].every(s=>updated.slice(configStart,at).includes(s)))throw Error('Unexpected Playwright options parser');
  const tuning=`  // Use a short settle delay only in a named, resumed Pico extension.
  if (result2.extension && result2.background && result2.resumeSession &&
      /^Pico-[a-f0-9]{16}$/i.test(result2.sessionName || "") && !configFile &&
      envOverrides.timeouts?.settle == null && cliOverrides.timeouts?.settle == null &&
      result2.timeouts?.settle === 500)
    result2 = { ...result2, timeouts: { ...result2.timeouts, settle: 150 } };
`;
  const output=updated.slice(0,at)+tuning+updated.slice(at);
  new Script(output,{filename:'coreBundle.js'});
  return output;
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  if(process.argv.length!==4)throw Error('Usage: node prepare-playwright-connector.mjs <input> <new-output>');
  const input=await readFile(process.argv[2],'utf8');
  const output=prepareConnector(input);
  await writeFile(process.argv[3],output,{flag:'wx',mode:0o600});
}

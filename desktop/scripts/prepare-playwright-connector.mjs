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

export function prepareConnector(input){
  const updated=prepareStability(input);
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

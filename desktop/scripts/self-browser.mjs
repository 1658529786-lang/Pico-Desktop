// The signed self-v1 images carry their own desktop adapter. Keep the
// public route and internal Playwright implementation separately verified.
import {join} from 'node:path';
import {readRegular,must,sha} from './fix-guard.mjs';
import {protectContext} from './browser-context.mjs';
import {prepareConnector} from './prepare-playwright-connector.mjs';
const ports=JSON.parse(readRegular(join(import.meta.dirname,'self-browser.json')));
export function selfBrowserModule(name,publicBytes,original){
  const port=ports[name];
  must(port&&sha(publicBytes)===port.public&&sha(original)===port.from,
    'Review both browser adapters before packing '+name);
  const lines=original.toString('utf8').match(/[^\n]*\n|[^\n]+$/g);
  let end=lines.length;
  for(const change of port.updates.toReversed()){
    const at=change.at-1;
    must(Number.isSafeInteger(at)&&at>=0&&Number.isSafeInteger(change.delete)&&change.delete>=0&&
      at+change.delete<=end&&Array.isArray(change.insert)&&change.insert.every(s=>typeof s==='string'),
      'Invalid browser port '+name);
    lines.splice(at,change.delete,...change.insert);
    end=at;
  }
  const bytes=Buffer.from(lines.join(''));
  must(sha(bytes)===port.to,'Unexpected self browser adapter '+name);
  return bytes;
}
export const connectorFile='extension/node_modules/playwright-core/lib/coreBundle.js';
export const isReviewedConnector=data=>Buffer.isBuffer(data)&&
  sha(data)==='8d30b2c03cd24f37dff42e18e6ee0c38935c8cb41cf421faf33c2108aff28c43';
export function selfConnector(original){
  must(sha(original)==='7a80a1c33b10a72f91c10eea77682912bb72ddabe38405a6669ae59dda423339','Review changed Playwright connector before packaging');
  const result=Buffer.from(protectContext(prepareConnector(original.toString('utf8'))));
  must(isReviewedConnector(result),'Review updated Playwright output before packaging');
  return result;
}

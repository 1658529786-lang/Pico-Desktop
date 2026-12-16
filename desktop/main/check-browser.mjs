// Spawned by Pico's bundled Node only. This process receives no document
// addresses, workspace state, account data or existing browser profiles.
import {createRequire} from 'node:module';
import {join} from 'node:path';
let browser,phase='PLAYWRIGHT',result='PLAYWRIGHT';
try{
  const {chromium}=createRequire(import.meta.url)(join(process.env.PICO_RUNTIME_DIR,'node_modules/playwright/index.js'));
  phase='BROWSER_LAUNCH';
  browser=await chromium.launch({executablePath:process.argv[2],headless:true,chromiumSandbox:true,timeout:10000,
    args:['--disable-background-networking','--disable-component-update','--disable-sync','--no-first-run',
      '--host-resolver-rules=MAP * ~NOTFOUND']});
  phase='BROWSER_PAGE';
  const context=await browser.newContext({offline:true,serviceWorkers:'block'});
  const page=await context.newPage();
  page.setDefaultTimeout(3500);
  await page.setContent('<main><h1>Pico</h1><button onclick="this.textContent=\'OK\'">Test</button></main>');
  await page.getByRole('button',{name:'Test'}).click();
  if(await page.getByRole('button').innerText()!=='OK')throw Error('page');
  result='BROWSER_OK';
}catch(e){
  result=/EACCES|EPERM|ERR_(?:BLOCKED|ACCESS_DENIED)|blocked by policy|access is denied|拒绝访问/i.test(e.message)
    ?'BROWSER_DENIED':e.name==='TimeoutError'?'BROWSER_TIMEOUT':phase;
}finally{
  try{await browser?.close();}catch{}
}
process.stdout.write(result);

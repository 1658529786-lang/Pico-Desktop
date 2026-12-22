"""Run on a signed Pico.app on a Mac. Only synthetic credentials and an isolated profile are used."""
import argparse
import json
import os
import platform
import plistlib
import secrets
import socket
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('app',type=Path)
    parser.add_argument('--local-preview',action='store_true',help='Check a locally built ad hoc development copy only')
    parser.add_argument('--launch',action='store_true',help='Open the isolated test app and wait for normal Quit')
    args=parser.parse_args()
    if sys.platform!='darwin':
        raise SystemExit('This verification runs on a Mac.')
    app=args.app.resolve()
    if app.name!='Pico.app':
        raise SystemExit('Use an installed, signed Pico.app')
    with (app/'Contents/Info.plist').open('rb') as f:
        meta=plistlib.load(f)
    if meta.get('CFBundleIdentifier')!='io.pico.qa.desktop':
        raise SystemExit('Unexpected app identifier')
    subprocess.run(['/usr/bin/codesign','--verify','--deep','--strict',app],check=True)
    signed=subprocess.check_output(['/usr/bin/codesign','-d','--verbose=3',app],stderr=subprocess.STDOUT,text=True)
    if args.local_preview:
        if 'Signature=adhoc' not in signed:
            raise SystemExit('This is not an ad hoc development copy.')
    elif 'Authority=Developer ID Application:' not in signed:
        raise SystemExit('Use a Developer ID signed copy')
    res=app/'Contents/Resources'
    node=res/'rt/node/node'
    real_arm=subprocess.run(['/usr/sbin/sysctl','-n','hw.optional.arm64'],capture_output=True,text=True).stdout.strip()=='1'
    arch='arm64' if real_arm else 'x64'
    vendor='aarch64-apple-darwin' if real_arm else 'x86_64-apple-darwin'
    cli=res/'rt/codex/package/vendor'/vendor/'bin/codex'
    check="""const assert=require('node:assert/strict');
      assert.equal(process.platform,'darwin');
      assert.equal(process.arch,process.argv[1]);
      assert.equal(typeof require('node:sqlite').DatabaseSync,'function');
      assert.equal(typeof require('@napi-rs/keyring').AsyncEntry,'function');
      const rt=require('node:path').resolve('../rt/node_modules'),nested=rt+'/appium-xcuitest-driver/node_modules';
      const native='/prebuilds/darwin-'+process.arch+'/';
      for (const path of [rt,nested]) require(path+'/@appium/coresim'+native+'@appium+coresim.node');
      require(nested+'/appium-ios-tuntap'+native+'appium-ios-tuntap.node');
      assert.equal(typeof require(rt+'/sharp'),'function');
      import('./upstream/lib/desktop-runtime.mjs').then(m=>assert.equal(typeof m.startRuntime,'function'));"""
    with tempfile.TemporaryDirectory(prefix='pico-mac-check-') as tmp:
        home=Path(tmp)
        env={'HOME':tmp,'PATH':'/usr/bin:/bin:/usr/sbin:/sbin','LANG':'en_US.UTF-8',
             'TMPDIR':tmp,'CODEX_HOME':str(home/'codex'),'QAH_NO_FOCUS':'1','QAH_TEST_PROFILE':'1'}
        subprocess.run([node,'-e',check,arch],cwd=res/'app',env=env,check=True,timeout=18)
        subprocess.run([res/'rt/python/bin/python3','-I','-B','-c',
                        "import sys,pytest,minium,PIL.Image,openpyxl,pymobiledevice3,apple_compress,loguru,ssl,sqlite3;import importlib.metadata as m;assert sys.version_info[:3]==(3,13,5) and m.version('minium')=='1.6.1' and m.version('pytest')=='8.2.0'"],
                       cwd=home,env=env,check=True,timeout=45)
        for exe,args_ in [('jdk/bin/java',['-version']),('jdk/bin/javac',['-version']),('jdk8/bin/javac',['-version']),('ios/ios',['--version'])]:
            subprocess.run([res/'rt'/exe,*args_],cwd=home,env=env,check=True,timeout=30)
        if int(platform.mac_ver()[0].split('.')[0])>=15:
            subprocess.run([res/'rt/pwsh/pwsh','-NoLogo','-NoProfile','-NonInteractive','-Command','$PSVersionTable.PSVersion.Major'],
                           cwd=home,env=env,check=True,timeout=30)
        subprocess.run([cli,'--version'],cwd=home,env=env,check=True,timeout=18)
        print('PASS',arch,'signature, Node, SQLite, Keychain binding, Appium native modules, sharp, Codex CLI and service import')
        if not args.launch:
            return
        with socket.socket() as probe:
            probe.bind(('127.0.0.1',0))
            port=probe.getsockname()[1]
        profile=home/'isolated'
        folder=profile/'upstream'
        folder.mkdir(parents=True)
        opts={'workspace':str(profile/'项目/app自动化'),'enabled':[],'mode':'bundled','projectMcp':False,'overlay':False,
              'motion':False,'agentHud':False,'autoSetup':False,'syncNotes':False,'values':{}}
        (profile/'settings.json').write_text(json.dumps({'version':1,'options':opts,'vault':''}),encoding='utf-8')
        (profile/'updates.json').write_text(json.dumps({'auto':False,'lastChecked':int(time.time()*1000)}),encoding='utf-8')
        cfg=json.loads((res/'app/upstream/pico.config.example.json').read_text('utf-8'))
        cfg['listen']={'host':'127.0.0.1','port':port}
        cfg['projects'][0]['driver']='directory'
        for key in ['teamRoot','queue']:
            cfg['projects'][0].pop(key,None)
        for key in ('PICO_INBOUND_TOKEN','PICO_CALLBACK_TOKEN','PICO_DOCS_TOKEN','PICO_RESULTS_TOKEN'):
            env[key]=secrets.token_urlsafe(36)
        (folder/'pico.config.json').write_text(json.dumps(cfg),encoding='utf-8')
        start=time.monotonic()
        proc=subprocess.Popen([app/'Contents/MacOS/Pico','--user-data-dir='+str(profile)],cwd=home,env=env)
        url='http://127.0.0.1:'+str(port)+'/healthz'
        local=urllib.request.build_opener(urllib.request.ProxyHandler({}))
        ready=False
        try:
            while time.monotonic()-start<30 and proc.poll() is None:
                try:
                    with local.open(url,timeout=1) as response:
                        ready=json.load(response)=={'ready':True}
                    if ready:
                        break
                except (OSError,urllib.error.URLError):
                    pass
                time.sleep(.2)
            if not ready:
                raise SystemExit('No healthy gateway in 30 seconds')
            print('PASS listener ready after %.2fs. Inspect the overview, minimize and restore, then use Quit Pico.'%(time.monotonic()-start),flush=True)
            while proc.poll() is None:
                time.sleep(1)
                if proc.poll() is None:
                    try:
                        with local.open(url,timeout=1) as response:
                            if json.load(response)!={'ready':True}:
                                raise SystemExit('Unexpected health response')
                    except OSError:
                        try:
                            proc.wait(timeout=7)
                        except subprocess.TimeoutExpired:
                            raise SystemExit('Gateway lost while app still running')
            if proc.returncode:
                raise SystemExit('The app terminated abnormally')
            with socket.socket() as probe:
                probe.settimeout(1)
                if probe.connect_ex(('127.0.0.1',port))==0:
                    raise SystemExit('A listener remains on the test port')
            print('PASS normal application exit released the test port')
        finally:
            if proc.poll() is None:
                print('Quit the isolated app before the temporary profile can be removed.',flush=True)
                proc.wait()

if __name__=='__main__':
    main()

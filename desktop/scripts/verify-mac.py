"""Offline audit of both generated macOS archives. Does not assert that macOS ran them."""
import argparse
import hashlib
import json
import plistlib
import posixpath
import re
import stat
import struct
import zipfile
from pathlib import Path

BASE='Pico.app/Contents/'
RES=BASE+'Resources/'
APP=RES+'app/'

def check(v,reason):
    if not v:
        raise ValueError(reason)

def sha256(path):
    # Xcode Command Line Tools on recent Macs may include Python 3.9.
    h=hashlib.sha256()
    with path.open('rb') as f:
        for block in iter(lambda:f.read(1024*1024),b''):
            h.update(block)
    return h.hexdigest()

def audit(path,arch,expected=None):
    digest=sha256(path)
    check(expected is None or digest==expected.lower(),'archive digest mismatch')
    cpu={'x64':0x1000007,'arm64':0x100000c}[arch]
    vendor={'x64':'x86_64','arm64':'aarch64'}[arch]+'-apple-darwin'
    with zipfile.ZipFile(path) as z:
        names=set(z.namelist())
        check(len(names)==len(z.infolist()),'duplicate archive member')
        check(z.testzip() is None,'ZIP CRC mismatch')
        links={}
        modes={i.filename:i.external_attr>>16 for i in z.infolist()}
        native={}
        for i in z.infolist():
            n=i.filename
            check(i.create_system==3 and n.startswith('Pico.app/') and posixpath.normpath(n)==n,'unsafe path '+n)
            check(not re.search(r'(?:\.exe|\.bat|\.key|\.pfx|\.sqlite|\.sqlite-wal|/credentials.bin|/settings.json|/pico.config.json|/default_app.asar)$',n,re.I),n)
            if n.lower().endswith(('.dll','.ps1')):
                check(n.startswith(RES+'rt/pwsh/'),'Non-runtime DLL or script '+n)
                if n.lower().endswith('.dll'):
                    check(b'BSJB' in z.read(i),'Expected .NET managed assembly '+n)
            if stat.S_ISLNK(modes[n]):
                target=z.read(i).decode()
                resolved=posixpath.normpath(posixpath.join(posixpath.dirname(n),target))
                check(resolved.startswith(BASE),'external link')
                links[n]=resolved
                continue
            with z.open(i) as f:
                head=f.read(32)
                if head[:4]==b'\xcf\xfa\xed\xfe':
                    require_cpu=struct.unpack_from('<I',head,4)[0]
                    check(require_cpu==cpu,'wrong architecture '+n)
                    _,cmdbytes=struct.unpack_from('<II',head,16)
                    cmds=f.read(cmdbytes)
                    offset=0
                    minimum=''
                    while offset<len(cmds):
                        cmd,size=struct.unpack_from('<II',cmds,offset)
                        check(8<=size<=len(cmds)-offset,n)
                        if cmd in (0x32,0x24):
                            val=struct.unpack_from('<I',cmds,offset+(12 if cmd==0x32 else 8))[0]
                            minimum=f'{val>>16}.{val>>8&255}.{val&255}'
                        offset+=size
                    native[n]=minimum
        for original,target in links.items():
            cur=target
            for _ in range(20):
                key=next((k for k in links if cur==k or cur.startswith(k+'/')),None)
                if key is None:
                    break
                cur=links[key]+cur[len(key):]
            check(cur in names or any(name.startswith(cur+'/') for name in names),'broken link '+original)
        check(len(links)>=10,'missing framework symlinks')
        meta=plistlib.loads(z.read(BASE+'Info.plist'))
        check(meta['CFBundleExecutable']=='Pico' and meta['CFBundleIdentifier']=='io.pico.qa.desktop','bad plist')
        check(meta['CFBundleDocumentTypes'][0]['LSHandlerRank']=='Alternate','unexpected file association')
        check({'pdf','md','jpg','png','xlsx','docx'}.issubset(meta['CFBundleDocumentTypes'][0]['CFBundleTypeExtensions']),'Finder types')
        check(meta['CFBundleIconFile']=='Pico.icns' and z.read(RES+'Pico.icns')[:4]==b'icns','icon')
        helpers=[item for item in names if item.startswith(BASE+'Frameworks/Pico Helper') and item.endswith('.app/Contents/Info.plist')]
        check(len(helpers)==4,'helpers')
        binaries=[BASE+'MacOS/Pico',RES+'rt/node/node',APP+'node_modules/@napi-rs/keyring-darwin-'+arch+'/keyring.darwin-'+arch+'.node']
        binaries.extend(RES+'rt/codex/package/vendor/'+vendor+'/'+name for name in ['bin/codex','bin/codex-code-mode-host','codex-path/rg'])
        for name in helpers:
            data=plistlib.loads(z.read(name))
            binaries.append(posixpath.dirname(name)+'/MacOS/'+data['CFBundleExecutable'])
        binaries.extend(RES+'rt/'+tool for tool in ['ios/ios','jdk/bin/java','jdk/bin/javac','jdk8/bin/javac','pwsh/pwsh',
                                                             'python/bin/python3.13'])
        modules=RES+'rt/node_modules/'
        driver=modules+'appium-xcuitest-driver/node_modules/'
        for base in [modules,driver]:
            if arch=='arm64':
                binaries.append(base+'@appium/coresim/prebuilds/darwin-arm64/@appium+coresim.node')
            else:
                core=base+'@appium/coresim/'
                spec=json.loads(z.read(core+'binding.gyp'))['targets'][0]
                for rel in spec['sources']:
                    check(core+rel in names,'missing Intel simulator source '+rel)
        if arch=='arm64':
            binaries.append(driver+'appium-ios-tuntap/prebuilds/darwin-arm64/appium-ios-tuntap.node')
        else:
            for header in ['node_api.h','openssl/ssl.h','openssl/archs/darwin64-x86_64-cc/asm/include/openssl/ssl.h']:
                check(RES+'rt/node/include/node/'+header in names,'missing Intel headers '+header)
            for src in ['tuntap','native/file_descriptor','native/debug_log','native/tun_backend_darwin',
                        'native/tunnel_ssl','native/tunnel_forwarder']:
                check(driver+'appium-ios-tuntap/src/'+src+'.cc' in names,'missing Intel tunnel source '+src)
            check(driver+'node-addon-api/napi.h' in names,'missing C++ bindings')
        for item in binaries:
            check(item in native and modes[item]&0o111==0o111,'missing executable '+item)
        min_native=max((tuple(map(int,val.split('.'))) for name,val in native.items() if val and not name.startswith(RES+'rt/pwsh/')),default=(0,))
        pwsh_min=max((tuple(map(int,val.split('.'))) for name,val in native.items() if val and name.startswith(RES+'rt/pwsh/')),default=(0,))
        check(pwsh_min<=(15,0,0),'PowerShell minimum runtime')
        for name in ['node_modules/appium-mcp/dist/index.js','node_modules/appium-uiautomator2-driver/package.json',
                     'node_modules/appium-xcuitest-driver/package.json','frontend/node_modules/typescript/lib/typescript.js',
                     'maven/bin/mvn','pnpm.tgz','python/lib/python3.13/site-packages/minium/__init__.py',
                     'python/lib/python3.13/site-packages/pymobiledevice3/__init__.py','python/lib/python3.13/site-packages/pytest/__init__.py',
                     'python/lib/python3.13/site-packages/PIL/Image.py','python/lib/python3.13/site-packages/loguru/__init__.py',
                     'python/lib/python3.13/site-packages/apple_compress/__init__.py','python/bin/python3']:
            check(RES+'rt/'+name in names,'missing runtime component '+name)
        min_system=tuple(map(int,meta['LSMinimumSystemVersion'].split('.')))+(0,)
        check(min_native<=min_system,('Native platform minimum',min_native,min_system))
        config=json.loads(z.read(APP+'package.json'))
        check(config['main']=='main/index.mjs' and config['version']==meta['CFBundleVersion']==meta['CFBundleShortVersionString'],'application entry point')
        for name in ['main/preload.cjs','main/index.mjs','main/macos.mjs','main/mac-feed.mjs','main/mac-desktop.mjs','main/mac-updates.mjs','main/upstream-child.mjs',
                     'main/upstream-supervisor.mjs','upstream/lib/desktop-runtime.mjs','upstream/pico.config.example.json',
                     'ui/index.html','ui/ui.css','ui/ui.js','assets/tray.png','shared/update-key.json','shared/local-tools.mjs',
                     'node_modules/smol-toml/package.json','node_modules/@napi-rs/keyring/package.json']:
            check(APP+name in names,name)
        ui=z.read(APP+'ui/ui.js').decode()
        for label in ['上游接入','任务中心','设备与进程','Pico HUD','用例库','项目工具','代码仓库','团队知识库','偏好设置','Mac 版','新建提测','桌面灵动岛','软件更新','⌘ K']:
            check(label in ui,'missing UI surface '+label)
        check('mac-window-drag' in z.read(APP+'ui/ui.css').decode(),'Mac layout')
        check('darwin' in z.read(APP+'template/work/runtime-paths.mjs').decode(),'starter runtime')
        manifest=json.loads(z.read(APP+'template/manifest.json'))
        check(manifest.get('publicStarter') and not manifest.get('team'),'unexpected template')
        for rel,h in manifest['files'].items():
            check(hashlib.sha256(z.read(APP+'template/'+rel)).hexdigest()==h,'template digest '+rel)
        for name in names:
            if name.startswith((APP+'main/',APP+'shared/',APP+'upstream/lib/')) and name.endswith(('.mjs','.cjs')):
                src=z.read(name).decode()
                for dep in re.findall(r'(?:from\s*|import\(\s*)[\'"](\.{1,2}/[^\'"]+\.(?:mjs|cjs|json))[\'"]',src):
                    check(posixpath.normpath(posixpath.join(posixpath.dirname(name),dep)) in names,'missing module '+name+' '+dep)
        return {'archive':path.name,'sha256':digest,'arch':arch,'entries':len(names),
                    'nativeBinaries':len(native),'helpers':len(helpers),'symlinks':len(links),'starterFiles':len(manifest['files']),
                    'minimum':meta['LSMinimumSystemVersion'],'powershellMinimum':'.'.join(map(str,pwsh_min)),'macOSRuntimeTested':False,'distributionSigned':False,
                    'appiumNative':'arm64 prebuilt' if arch=='arm64' else 'requires compilation on signing Mac from bundled inputs'}

if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('file',type=Path)
    parser.add_argument('--arch',required=True,choices=['arm64','x64'])
    args=parser.parse_args()
    print(json.dumps(audit(args.file,args.arch),ensure_ascii=False))

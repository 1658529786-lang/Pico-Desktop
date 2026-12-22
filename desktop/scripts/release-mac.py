"""Build a personal Mac development app or sign a distributable with Developer ID."""
import argparse
import json
import os
import importlib.util
import plistlib
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

def run(*args):
    subprocess.run([str(v) for v in args],check=True)

def verifier():
    path=Path(__file__).with_name('verify-mac.py')
    spec=importlib.util.spec_from_file_location('verify_mac',path)
    mod=importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod

def build_intel_ios(app):
    # The pinned Appium packages only ship ARM prebuilds. Use their shipped source
    # and the same Node binary/headers as the packaged runner, without npm, brew or downloads.
    runtime=app/'Contents/Resources/rt'
    modules=runtime/'node_modules'
    nested=modules/'appium-xcuitest-driver/node_modules'
    shared=['/usr/bin/xcrun','--sdk','macosx','clang++','-std=c++17','-stdlib=libc++','-O2','-fPIC',
            '-arch','x86_64','-mmacosx-version-min=13.5','-bundle','-bundle_loader',runtime/'node/node',
            '-DNAPI_VERSION=8','-DNAPI_CPP_EXCEPTIONS','-I',runtime/'node/include/node']
    coresim=nested/'@appium/coresim'
    build=json.loads((coresim/'binding.gyp').read_text(encoding='utf-8'))['targets'][0]
    sources=[coresim/rel for rel in build['sources']]
    frameworks=build['xcode_settings']['OTHER_LDFLAGS']
    dest=Path('prebuilds/darwin-x64/@appium+coresim.node')
    print('Building Appium for Intel. This uses the installed Apple toolchain.',flush=True)
    (coresim/dest).parent.mkdir(parents=True,exist_ok=True)
    run(*shared,'-fobjc-arc','-fobjc-exceptions','-I',nested/'node-addon-api',*sources,
        *frameworks,'-o',coresim/dest)
    other=modules/'@appium/coresim'
    if (coresim/'package.json').read_bytes()!=(other/'package.json').read_bytes():
        raise SystemExit('Unexpected @appium/coresim version mismatch')
    (other/dest).parent.mkdir(parents=True,exist_ok=True)
    shutil.copy2(coresim/dest,other/dest)
    tunnel=nested/'appium-ios-tuntap'
    output=tunnel/'prebuilds/darwin-x64/appium-ios-tuntap.node'
    output.parent.mkdir(parents=True,exist_ok=True)
    sources=[tunnel/'src/native'/(part+'.cc') for part in ['file_descriptor','debug_log','tun_backend_darwin',
                                                           'tunnel_ssl','tunnel_forwarder']]
    # Resolve the Node-API and TLS symbols at link time against the exact Node
    # executable which loads the add-on. Fail if any of them are absent.
    run(*shared,'-I',nested/'node-addon-api',tunnel/'src/tuntap.cc',*sources,
        '-framework','SystemConfiguration','-framework','CoreFoundation','-lz','-o',output)
    for target in [coresim/dest,other/dest,output]:
        target.chmod(0o755)
        run('/usr/bin/lipo',target,'-verify_arch','x86_64')

def sign_bundle(app,folder,identity):
    entitlements=folder/'runtime.entitlements'
    entitlements.write_bytes(plistlib.dumps({'com.apple.security.cs.allow-jit':True}))
    def sign(item,jit=False):
        args=['/usr/bin/codesign','--force','--sign',identity]
        if identity!='-':
            args.extend(['--timestamp','--options','runtime'])
        if jit:
            args.extend(['--entitlements',entitlements])
        run(*args,item)
    # Leaf binaries first, then nested bundles deepest first, then the main app.
    items=sorted((f for f in app.rglob('*') if not f.is_symlink()),key=lambda f:len(f.parts),reverse=True)
    for item in items:
        if not item.is_file():
            continue
        with item.open('rb') as stream:
            header=stream.read(4)
        if header!=b'\xcf\xfa\xed\xfe':
            continue
        if item.parent.name=='MacOS' and item.parent.parent.parent.suffix=='.app':
            continue
        sign(item,item.name in ('node','pwsh','java','javac','javadoc','jshell'))
    for item in items:
        if item.is_dir() and item.suffix in ('.app','.framework','.xpc'):
            sign(item,item.name.startswith('Pico Helper'))
    sign(app,True)
    run('/usr/bin/codesign','--verify','--deep','--strict','--verbose=2',app)

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('archive',type=Path)
    parser.add_argument('--arch',choices=['x64','arm64'],required=True)
    parser.add_argument('--sha256',required=True,help='Expected digest from the local build record')
    mode=parser.add_mutually_exclusive_group(required=True)
    mode.add_argument('--identity',help='Full Developer ID Application identity from your Mac keychain')
    mode.add_argument('--local-preview',action='store_true',help='Local development code signature only, no distribution, upload or change to system settings')
    parser.add_argument('--dmg',type=Path,help='Also create a signed drag-to-Applications disk image')
    parser.add_argument('--notary-profile',help='Only this option submits the signed ZIP to the Apple notary service')
    parser.add_argument('--out',type=Path,required=True)
    args=parser.parse_args()
    if sys.platform!='darwin':
        raise SystemExit('Run on the target Mac.')
    if args.local_preview:
        if args.notary_profile or args.dmg or args.out.name!='Pico.app':
            raise SystemExit('Use a new Pico.app path; a development build cannot be distributed.')
        args.identity='-'
    elif not args.identity.startswith('Developer ID Application: ') or args.out.suffix!='.zip':
        raise SystemExit('Developer ID Application identity and a new ZIP path are required.')
    if args.dmg and (not args.notary_profile or args.dmg.suffix!='.dmg'):
        raise SystemExit('The distribution DMG also needs the notary profile and a .dmg extension.')
    for dest in [args.out,args.dmg,args.out.with_suffix('.release.json') if args.notary_profile else None]:
        if dest and (dest.exists() or dest.is_symlink() or not dest.parent.is_dir()):
            raise SystemExit('Choose a new output in an existing folder.')
    if not shutil.which('codesign') or not shutil.which('ditto'):
        raise SystemExit('Missing the system code signing and archive tools.')
    verify=verifier()
    verify.audit(args.archive,args.arch,args.sha256)
    with tempfile.TemporaryDirectory(prefix='pico-release-') as tmp:
        folder=Path(tmp)
        run('/usr/bin/ditto','-x','-k',args.archive,folder)
        app=folder/'Pico.app'
        if args.arch=='x64':
            build_intel_ios(app)
        sign_bundle(app,folder,args.identity)
        if args.local_preview:
            run('/usr/bin/ditto',app,args.out)
            run('/usr/bin/codesign','--verify','--deep','--strict',args.out)
            print('Local development preview only:',args.out)
            return
        if args.notary_profile:
            upload=folder/'signed.zip'
            run('/usr/bin/ditto','-c','-k','--keepParent',app,upload)
            run('/usr/bin/xcrun','notarytool','submit',upload,'--keychain-profile',args.notary_profile,'--wait')
            run('/usr/bin/xcrun','stapler','staple',app)
            run('/usr/bin/xcrun','stapler','validate',app)
            run('/usr/sbin/spctl','--assess','--type','execute','--verbose=2',app)
        run('/usr/bin/ditto','-c','-k','--keepParent',app,args.out)
        digest=verify.sha256(args.out)
        print('Notarized:',bool(args.notary_profile),'SHA256:',digest)
        if args.notary_profile:
            info=plistlib.loads((app/'Contents/Info.plist').read_bytes())
            proof={'platform':'darwin-'+args.arch,'id':info['CFBundleIdentifier'],'version':info['CFBundleVersion'],
                   'sha256':digest,'notarized':True,'size':args.out.stat().st_size}
            args.out.with_suffix('.release.json').write_text(json.dumps(proof,indent=2)+'\n',encoding='utf-8')
        if args.dmg:
            volume=folder/'volume'
            volume.mkdir()
            run('/usr/bin/ditto',app,volume/'Pico.app')
            os.symlink('/Applications',volume/'Applications',target_is_directory=True)
            run('/usr/bin/hdiutil','create','-srcfolder',volume,'-volname','Pico','-fs','HFS+','-format','UDZO',args.dmg)
            run('/usr/bin/codesign','--sign',args.identity,'--timestamp',args.dmg)
            run('/usr/bin/xcrun','notarytool','submit',args.dmg,'--keychain-profile',args.notary_profile,'--wait')
            run('/usr/bin/xcrun','stapler','staple',args.dmg)
            run('/usr/bin/xcrun','stapler','validate',args.dmg)
            run('/usr/bin/hdiutil','verify',args.dmg)
            run('/usr/sbin/spctl','--assess','--type','open','--context','context:primary-signature','--verbose=2',args.dmg)

if __name__=='__main__':
    main()

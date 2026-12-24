"""Create a personal, ad hoc signed Pico.app in a new directory. No downloads or elevated access."""
import argparse
import json
import platform
import re
import shutil
import subprocess
import sys
from pathlib import Path

TOOLS=Path(__file__).resolve().parent
MINIMUM=(13,5)
NAME='Pico-1.1.14-macOS-{}-unsigned.zip'

def native_arch():
    # uname alone would report Intel when Python runs under Rosetta.
    result=subprocess.run(['/usr/sbin/sysctl','-n','hw.optional.arm64'],capture_output=True,text=True)
    return 'arm64' if result.stdout.strip()=='1' or platform.machine()=='arm64' else 'x64'

def select(folder,arch,archive=None):
    name=NAME.format(arch)
    hashes=json.loads((folder/'hashes.json').read_text(encoding='utf-8'))
    expect=hashes.get(name,'')
    if not re.fullmatch('[0-9a-f]{64}',expect):
        raise SystemExit('缺少这一版本的构建校验记录。请使用同批发布的预览工具。')
    choices=[archive] if archive is not None else [folder/name,folder.parent/name]
    for f in choices:
        if f.name==name and f.is_file() and not f.is_symlink():
            return f,expect
    raise SystemExit('找不到匹配的压缩包。请保留原文件名和 ZIP 格式，放在工具文件夹内或与文件夹并列。\n'+name)

def destination(parent):
    out=parent/'Pico-预览-1.1.14'
    if out.exists() or out.is_symlink():
        raise SystemExit('该目录已经存在，为保护原有版本，未覆盖任何文件。\n'+str(out))
    return out/'Pico.app'

def main():
    p=argparse.ArgumentParser(description='在本机为 Pico 创建开发预览')
    p.add_argument('--archive',type=Path,help='指定未解压的 Pico 预览 ZIP')
    args=p.parse_args()
    if sys.platform!='darwin':
        raise SystemExit('请在目标 Mac 上运行本机预览工具。')
    if tuple(map(int,platform.mac_ver()[0].split('.')[:2]))<MINIMUM:
        raise SystemExit('需要 macOS 13.5 或更新版本。')
    if sys.version_info<(3,9):
        raise SystemExit('请使用 Python 3.9 或更高版本。')
    arch=native_arch()
    archive,sha=select(TOOLS,arch,args.archive)
    out=destination(Path.home()/'Applications')
    print('准备本机开发预览，架构为 '+arch+'。校验、展开和签名可能需要几分钟。',flush=True)
    if shutil.disk_usage(Path.home()).free<8*1024**3:
        raise SystemExit('本机预览展开和签名时请预留至少 8 GiB 可用空间。')
    out.parent.mkdir(parents=True,exist_ok=False)
    try:
        opts=[sys.executable,'-I','-B']
        subprocess.run([*opts,TOOLS/'release-mac.py',archive,'--arch',arch,'--sha256',sha,
                        '--out',out,'--local-preview'],check=True)
        subprocess.run([*opts,TOOLS/'smoke-mac.py',out,'--local-preview'],check=True)
    except (subprocess.CalledProcessError,OSError) as e:
        # Remove only an empty directory created by this invocation. Preserve failed builds.
        try:
            out.parent.rmdir()
        except OSError:
            pass
        raise SystemExit('构建或自检未通过，请保留上面的失败记录。未变更系统安全设置。\n'+str(e))
    print('本地工具自检通过。请在访达中打开以下位置，双击 Pico 开始使用。\n'+str(out),flush=True)
    print('这是本机开发预览，尚未做 Apple Developer ID 签名和公证。')

if __name__=='__main__':
    main()

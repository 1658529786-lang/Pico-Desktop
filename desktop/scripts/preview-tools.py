"""Bundle the per-build hashes and offline Mac preparation scripts."""
import argparse
import importlib.util
import json
import stat
import zipfile
from pathlib import Path

ROOT=Path(__file__).resolve().parent
PREFIX='Pico-Mac-工具/'

def load(stem):
    spec=importlib.util.spec_from_file_location(stem,ROOT/(stem+'.py'))
    module=importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module

def add(z,name,data,mode=0o644):
    entry=zipfile.ZipInfo(PREFIX+name,(2026,12,21,0,0,0))
    entry.create_system=3
    entry.external_attr=(stat.S_IFREG|mode)<<16
    entry.compress_type=zipfile.ZIP_DEFLATED
    z.writestr(entry,data)

def package(folder):
    verify,preview=load('verify-mac'),load('preview-mac')
    docs=[]
    for arch in ('arm64',):
        path=folder/preview.NAME.format(arch)
        docs.append(verify.audit(path,arch))
    hashes={d['archive']:d['sha256'] for d in docs}
    archive=folder/'Pico-Mac-预览工具.zip'
    with zipfile.ZipFile(archive,'x') as z:
        for item in ('preview-mac.py','verify-mac.py','release-mac.py','smoke-mac.py'):
            add(z,item,(ROOT/item).read_text(encoding='utf8').encode())
        add(z,'本机生成预览.command',(ROOT/'preview-mac.command').read_text(encoding='utf8').encode(),0o755)
        add(z,'hashes.json',json.dumps(hashes,indent=2).encode())
        add(z,'使用说明.txt',(
            'Pico 1.1.14 · Mac 本机开发预览\n\n'
            '仅使用你信任的内部构建。保留与本文件夹并列的 Pico 原始 ZIP，无需解压应用包。\n'
            '安装了 Xcode 命令行工具和 Python 3.9 以上版本后，双击「本机生成预览.command」。\n'
            '程序会选择匹配的芯片版本、核对文件、在本机进行开发签名和运行环境检查。\n'
            '生成位置为 ~/Applications/Pico-预览-1.1.14/Pico.app，不会覆盖原有应用。\n'
            '本工具不会修改系统安全策略、下载依赖或上传文件。如系统拦截，请使用团队正式签名和公证的构建。\n'
            '本机预览不用于对外分发。正式发布只能由有权限的发布人员在 Mac 上完成。\n'
        ).encode())
    with zipfile.ZipFile(archive) as check:
        if check.testzip() or check.read(PREFIX+'本机生成预览.command').split(b'\n')[0]!=b'#!/bin/bash':
            raise ValueError('Invalid helper archive')
    return docs

if __name__=='__main__':
    p=argparse.ArgumentParser()
    p.add_argument('directory',type=Path)
    print(json.dumps(package(p.parse_args().directory),indent=2,ensure_ascii=False))

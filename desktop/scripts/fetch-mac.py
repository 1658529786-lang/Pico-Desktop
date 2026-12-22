"""Download the pinned Mac inputs, or audit them locally with --offline."""
import argparse
import hashlib
import json
import re
import subprocess
import tempfile
from pathlib import Path
from urllib.parse import urlsplit

HERE=Path(__file__).resolve().parent

def manifest():
    load=lambda name:json.loads((HERE/name).read_text(encoding='utf-8'))
    inputs=load('mac-inputs.json')
    urls=load('mac-urls.json')
    if set(inputs)!=set(urls)|{'portable.rt'}:
        raise ValueError('macOS input and URL manifests differ')
    records={Path(name):(url,inputs[name]) for name,url in urls.items()}
    python=load('mac-python.json')
    files=python['python']+[python['minium']]
    for row in python['wheels'].values():
        files.extend(row.values())
    for name,url,digest in files:
        key=Path('macpy')/name
        if Path(name).name!=name or (key in records and records[key]!=(url,digest)):
            raise ValueError('Ambiguous Python input '+name)
        records[key]=(url,digest)
    for path,(url,sha) in records.items():
        parsed=urlsplit(url)
        if not (parsed.scheme=='https' and parsed.hostname in {'github.com','registry.npmjs.org','nodejs.org',
                'files.pythonhosted.org','corretto.aws'} and parsed.username is None and parsed.password is None
                and re.fullmatch(r'[0-9a-f]{64}',sha) and re.fullmatch(r'[\w.+-]+',path.name)
                and not path.is_absolute() and '..' not in path.parts and path.parent in (Path('.'),Path('macpy'))):
            raise ValueError('Invalid input '+str(path))
    return records,inputs['portable.rt']

def verify(path,digest):
    h=hashlib.sha256()
    with path.open('rb') as stream:
        for block in iter(lambda:stream.read(1024*1024),b''):
            h.update(block)
    if h.hexdigest()!=digest:
        raise ValueError('Checksum failure, file left unchanged: '+path.name)

def main():
    p=argparse.ArgumentParser()
    p.add_argument('assets',type=Path)
    p.add_argument('--offline',action='store_true')
    args=p.parse_args()
    files,portable=manifest()
    root=args.assets.resolve()
    verify(root/'portable.rt',portable)
    for name,(url,sha) in files.items():
        target=root/name
        if target.parent.is_symlink() or target.is_symlink() or root not in target.resolve().parents:
            raise ValueError('Refusing link: '+str(name))
        if args.offline or target.exists():
            verify(target,sha)
            continue
        target.parent.mkdir(exist_ok=True,parents=True)
        with tempfile.TemporaryDirectory(dir=target.parent,prefix='.pico-') as temp:
            stage=Path(temp)/'download'
            subprocess.run(['curl','-q','-fsSL','--proto','=https','--proto-redir','=https','--retry','2',
                            '--connect-timeout','20','--max-time','900','--output',stage,url],check=True)
            verify(stage,sha)
            if target.exists():
                raise ValueError('Target appeared: '+str(name))
            stage.rename(target)
    print('Verified',len(files)+1,'macOS build inputs')

if __name__=='__main__':
    main()

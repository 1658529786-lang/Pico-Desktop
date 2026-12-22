"""Check the packaged runtime's required dependency edges for Darwin, without executing vendor code."""
import argparse
import email
import json
import posixpath
import zipfile
from pathlib import Path
try:
    from packaging.requirements import Requirement
    from packaging.specifiers import SpecifierSet
    from packaging.utils import canonicalize_name
except ImportError:
    from pip._vendor.packaging.requirements import Requirement
    from pip._vendor.packaging.specifiers import SpecifierSet
    from pip._vendor.packaging.utils import canonicalize_name

ROOT='Pico.app/Contents/Resources/'

def audit(path,arch):
    machine={'arm64':'arm64','x64':'x86_64'}[arch]
    environment={'platform_machine':machine,'platform_system':'Darwin','sys_platform':'darwin','os_name':'posix',
                 'python_version':'3.13','python_full_version':'3.13.5','implementation_name':'cpython',
                 'platform_python_implementation':'CPython','implementation_version':'3.13.5','extra':''}
    with zipfile.ZipFile(path) as z:
        errors=[]
        names=set(z.namelist())
        js=0
        packages={}
        for name in sorted(names):
            if not name.startswith(ROOT):
                continue
            if name.endswith(('.dist-info/METADATA','.egg-info/PKG-INFO')) and '/python3.13/site-packages/' in name:
                meta=email.message_from_bytes(z.read(name))
                key=canonicalize_name(meta['Name'])
                if key in packages or environment['python_full_version'] not in SpecifierSet(meta['Requires-Python'] or ''):
                    errors.append('Conflicting Python distribution '+key)
                packages[key]=meta
            if not name.endswith('/package.json') or '/node_modules/' not in name:
                continue
            parent=posixpath.dirname(name)
            member=parent.rsplit('/node_modules/',1)[-1]
            if member.count('/')!=int(member.startswith('@')):
                continue
            js+=1
            doc=json.loads(z.read(name))
            for dep in doc.get('dependencies',{}):
                if dep in doc.get('optionalDependencies',{}):
                    continue
                folder=parent
                while folder.startswith(ROOT):
                    if folder+'/node_modules/'+dep+'/package.json' in names:
                        break
                    folder=posixpath.dirname(folder)
                else:
                    errors.append('Node dependency missing '+member+' -> '+dep)
        for key,meta in packages.items():
            for text in meta.get_all('Requires-Dist') or []:
                req=Requirement(text)
                if req.marker and not req.marker.evaluate(environment):
                    continue
                hit=packages.get(canonicalize_name(req.name))
                if not hit or not req.specifier.contains(hit['Version']):
                    errors.append('Python dependency missing or mismatched '+key+' -> '+text)
        for name,version in [('minium','1.6.1'),('pytest','8.2.0')]:
            if name not in packages or packages[name]['Version']!=version:
                errors.append('Missing approved QA runtime '+name+' '+version)
        for rel in ['jdk/lib/security/cacerts','jdk/lib/server/libjvm.dylib','jdk/lib/modules','jdk8/lib/tools.jar',
                    'jdk8/jre/lib/rt.jar','jdk8/jre/lib/security/cacerts','jdk8/jre/lib/server/libjvm.dylib',
                    'node_modules/@img/sharp-darwin-'+arch+'/package.json','node_modules/fsevents/fsevents.node']:
            if ROOT+'rt/'+rel not in names:
                errors.append('Missing runtime component '+rel)
        if not js or not packages or errors:
            raise ValueError('Runtime dependencies failed. '+' | '.join(errors[:20]))
        return {'arch':arch,'nodePackages':js,'pythonDistributions':len(packages),'missingRequiredDependencies':0}

if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('archive',type=Path)
    parser.add_argument('--arch',required=True,choices=['arm64','x64'])
    args=parser.parse_args()
    print(json.dumps(audit(args.archive,args.arch)))

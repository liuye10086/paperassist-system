"""Offline, isolated PaperAssist release operations; all failed targets are retained."""
from __future__ import annotations
import argparse
from contextlib import contextmanager
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
import hashlib
from itertools import islice
import json
import os
from pathlib import Path, PurePosixPath
import re
import secrets
import shutil
import stat
import subprocess
import sys
import time
from uuid import UUID, uuid4

ROOT = Path(__file__).resolve().parents[2]
RUNTIME = ROOT / 'script/.runtime/stage10-batch04'
RELEASES = RUNTIME / 'releases'
BASE = 'sha256:299060c24730e5d7aeebab34b7f960ee5548e4ed2a76454a38eac80f78f3c10b'
POSTGRES = 'postgres@sha256:edb0c08dc33befd0262ab3b5cf1c4f3f8cfd8b09e88c05b45adee29d6761ddb6'
BROKER = 'rabbitmq:4.3.6-alpine@sha256:2cb43283d8bbd3caa6c0f0dc00e96c8de772df33df7fd8af6aee4d605aeb8ada'
RENDERER = 'sha256:8b341880cc1533d0a301e7c9ec60493aba67f1464e1efc00820db9044b15bfde'
# The legacy renderer identity and all locked fonts support Word field layout.
# Do not drop this preflight/startup dependency when retiring PDF generation.
FONTS = 'arial.ttf arialbd.ttf arialbi.ttf ariali.ttf simsun.ttc calibri.ttf calibrib.ttf calibrii.ttf calibriz.ttf calibril.ttf calibrili.ttf msyh.ttc msyhbd.ttc msyhl.ttc cambria.ttc simhei.ttf times.ttf timesbd.ttf timesbi.ttf timesi.ttf'.split()
IMAGE_ID = re.compile(r'sha256:[0-9a-f]{64}')
BIO_RECEIPTS = ('bio-runtime.json', 'single-cell-runtime.json', 'bio-insights-runtime.json',
                'bio-tabular-runtime.json', 'bulk-model-runtime.json', 'bulk-display-runtime.json')
RENDERER_TEMPLATE = '  renderer:\n    image: ${RELEASE_RENDERER_IMAGE}\n'
RENDERER_FILES = {
    'renderer.py': 'infra/pdf/renderer.py',
    'update_fields.py': 'infra/pdf/update_fields.py',
    'renderer-lock.json': 'backend/app/adapters/pdf_renderer_lock.json',
}


def utc(): return datetime.now(timezone.utc).isoformat()
def sha(path): return hashlib.sha256(Path(path).read_bytes()).hexdigest()
def read(path): return json.loads(Path(path).read_text(encoding='utf-8'))


def atomic(path, value):
    path=Path(path); temporary=path.with_name(path.name+'.'+uuid4().hex+'.writing')
    with temporary.open('x',encoding='utf-8',newline='\n') as stream:
        stream.write(json.dumps(value,ensure_ascii=False,indent=2,sort_keys=True) if not isinstance(value,str) else value)
        stream.flush(); os.fsync(stream.fileno())
    temporary.replace(path)


def private(directory):
    if os.name=='nt':
        import csv
        result=subprocess.run(['whoami','/user','/fo','csv','/nh'],capture_output=True,check=True,timeout=10)
        sid=next(csv.reader(result.stdout.decode('utf-8',errors='replace').splitlines()))[1]
        subprocess.run(['icacls',str(directory),'/inheritance:r','/grant:r',f'*{sid}:(OI)(CI)F'],capture_output=True,check=True,timeout=10)
    else: directory.chmod(0o700)


def validate_namespace(namespace):
    if not re.fullmatch('[a-z][a-z0-9-]{0,31}',namespace): raise ValueError('Invalid release namespace')
    return namespace


def new_directory(namespace):
    validate_namespace(namespace)
    directory=RELEASES/namespace
    if directory.exists(): raise ValueError('Fresh target already exists; retain it and choose another namespace')
    directory.mkdir(parents=True,exist_ok=False); private(directory)
    return directory.resolve()


def run(arguments, *, environment=None, timeout=120, input_text=None):
    try:
        result=subprocess.run(arguments,cwd=ROOT,env=environment,capture_output=True,text=True,
                              encoding='utf-8',errors='replace',input=input_text,timeout=timeout)
    except (OSError,subprocess.TimeoutExpired):
        raise RuntimeError('Local command unavailable or timed out; evidence retained') from None
    if result.returncode:
        # Third-party error messages can contain connection strings. Never relay them.
        raise RuntimeError('Local command failed (exit '+str(result.returncode)+'); inspect the isolated service privately')
    return result.stdout


def docker(arguments,**kwargs): return run(['docker',*arguments],**kwargs)


def environment(state):
    # Do not inherit application credentials or Docker Compose overrides.
    env={key:value for key,value in os.environ.items() if not key.startswith(('PAPERASSIST_','COMPOSE_','RELEASE_')) and key not in ('OPENAI_API_KEY','ANTHROPIC_API_KEY')}
    env.update(RELEASE_PROJECT=state['project'],RELEASE_NAMESPACE=state['namespace'],RELEASE_DIRECTORY=state['directory'],
               RELEASE_IMAGE=state['candidate']['image'],RELEASE_ROOT=str(ROOT),RELEASE_PORT=str(state['port']),RELEASE_FONTS=state['fonts'])
    return env


def candidate_compose(value, filename='compose.release.yml'):
    directory=Path(value['receipt']).parent
    manifest=directory/'source-manifest.json'; path=directory/'context'/filename
    if sha(manifest)!=value['source_manifest_sha256']: raise ValueError('Compose manifest binding differs')
    manifest_entries=read(manifest)
    entries=[entry for entry in manifest_entries if entry['path']==filename]
    if filename=='compose.release.bio.yml' and not entries:
        # Earlier candidates predate the optional overlay. Only their frozen files apply.
        return None
    if len(entries)!=1 or not path.is_file() or sha(path)!=entries[0]['sha256'] or path.stat().st_size!=entries[0]['bytes']:
        raise ValueError('Candidate Compose snapshot differs')
    input_entries=[entry for entry in manifest_entries if entry['path']=='input-images.json']
    if input_entries and filename=='compose.release.yml':
        inputs=directory/'context/input-images.json'
        if len(input_entries)!=1 or not inputs.is_file() or sha(inputs)!=input_entries[0]['sha256'] or inputs.stat().st_size!=input_entries[0]['bytes']:
            raise ValueError('Candidate input image snapshot differs')
        images=read(inputs)
        if (set(images)!={'base','postgres','broker','renderer'} or not all(IMAGE_ID.fullmatch(image) for image in images.values())
                or images!=value.get('preflight',{}).get('images')
                or RENDERER_TEMPLATE.replace('${RELEASE_RENDERER_IMAGE}',images['renderer']) not in path.read_text(encoding='utf-8')):
            raise ValueError('Candidate input image binding differs')
    return path


def verify_bio_receipts(directory, image):
    binding_path=directory/'release-binding.json'
    if directory.is_symlink() or binding_path.is_symlink() or not binding_path.is_file():
        raise ValueError('Missing release binding for the scientific probe receipts')
    binding=read(binding_path)
    if not isinstance(binding,dict) or not isinstance(image,str) or not IMAGE_ID.fullmatch(image) or binding.get('image_digest')!=image:
        raise ValueError('Scientific receipt image differs from the selected candidate')
    hashes={}
    for name in BIO_RECEIPTS:
        path=directory/name
        if path.is_symlink() or (path.exists() and not path.is_file()):
            raise ValueError('Invalid scientific receipt file')
        if path.is_file():
            hashes[name]=sha(path)
    if not hashes or hashes!=binding.get('receipts'):
        raise ValueError('Scientific receipt file set or SHA differs from its release binding')
    if 'bio-runtime.json' in hashes:
        base=read(directory/'bio-runtime.json')
        if not isinstance(base,dict) or base.get('image_digest')!=image:
            raise ValueError('Base scientific probe was produced for a different image')


def compose(state, arguments, **kwargs):
    files=['--file',str(candidate_compose(state['candidate']))]
    directory=state.get('directory')
    if directory and (Path(directory)/'bio-runtime').is_dir():
        overlay=candidate_compose(state['candidate'],'compose.release.bio.yml')
        if overlay is not None:
            verify_bio_receipts(Path(directory)/'bio-runtime',state['candidate']['image'])
            files.extend(['--file',str(overlay)])
    return docker(['compose','--project-name',state['project'],*files,*arguments],environment=environment(state),**kwargs)


def load(namespace, *, verify_resources=True):
    validate_namespace(namespace); directory=(RELEASES/namespace).resolve(); state=read(directory/'state.json')
    if (state.get('namespace')!=namespace or state.get('project')!='pa-release-'+namespace or state.get('root')!=str(ROOT)
            or state.get('directory')!=str(directory)):
        raise ValueError('Release identity mismatch')
    if verify_resources: owned(state)
    return state


def save(state): atomic(Path(state['directory'])/'state.json',state)


def require_complete_restore(state):
    if state.get('restore_pending'):
        raise ValueError('Incomplete restore requires a verified backup and a fresh namespace')


def named_resources(project, *, fresh=False):
    result={}
    for kind,suffixes in [('volume',['database','broker','research-staging','bio-staging','bio-insights-staging']),('network',['private','front'])]:
        names=set(docker([kind,'ls','--format','{{.Name}}']).splitlines())
        for suffix in suffixes:
            name=project+'_'+suffix
            if name not in names: continue
            if fresh: raise ValueError('Fresh Docker target already exists by exact resource name')
            resource=json.loads(docker([kind,'inspect',name]))[0]
            labels=resource.get('Labels') or {}
            if labels.get('com.docker.compose.project')!=project or labels.get('com.docker.compose.'+kind)!=suffix:
                raise ValueError('Docker resource binding differs')
            if kind=='network' and resource.get('Internal') is not (suffix=='private'):
                raise ValueError('Docker network isolation binding differs')
            result[name]=resource
    return result


def owned(state):
    resources=named_resources(state['project'])
    ids=docker(['ps','-aq','--filter','label=com.docker.compose.project='+state['project']]).split()
    if not ids: return []
    rows=json.loads(docker(['inspect',*ids]))
    result=[]
    for row in rows:
        identity,labels,status=row['Id'],row['Config']['Labels'],row['State']
        if labels.get('io.paperassist.release')!=state['namespace'] or labels.get('io.paperassist.workspace')!=str(ROOT):
            raise ValueError('Docker project collision')
        service=labels.get('com.docker.compose.service'); network=state['project']+'_private'
        attached=row.get('NetworkSettings',{}).get('Networks',{})
        allowed=[{network}]
        if service=='api': allowed.append({network,state['project']+'_front'})
        if set(attached) not in allowed or any(name not in resources or info.get('NetworkID')!=resources[name]['Id'] for name,info in attached.items()):
            raise ValueError('Container network binding differs')
        if service in ('db','broker'):
            volume=state['project']+('_database' if service=='db' else '_broker')
            target='/var/lib/postgresql' if service=='db' else '/var/lib/rabbitmq'
            mounts=[m for m in row.get('Mounts',[]) if m['Destination']==target]
            if volume not in resources or len(mounts)!=1 or mounts[0].get('Type')!='volume' or mounts[0].get('Name')!=volume:
                raise ValueError('Container volume binding differs')
        result.append(dict(id=identity,service=service,state=status,image=row.get('Image')))
    return result


def require_stopped(state, services):
    for item in owned(state):
        if item['service'] in services and (item['state']['Running'] or item['state'].get('ExitCode')==137 or item['state'].get('OOMKilled')):
            raise ValueError('Service did not stop gracefully; consistency is not established')


@contextmanager
def operation(state):
    # A persistent lock file serializes watch, backup, migration and switches.
    path=Path(state['directory'])/'operation.lock'
    with path.open('a+b') as stream:
        stream.seek(0); stream.write(b'0'); stream.flush(); stream.seek(0)
        if os.name=='nt':
            import msvcrt
            msvcrt.locking(stream.fileno(),msvcrt.LK_NBLCK,1)
        else:
            import fcntl
            fcntl.flock(stream,fcntl.LOCK_EX|fcntl.LOCK_NB)
        try: yield
        finally:
            stream.seek(0)
            if os.name=='nt': msvcrt.locking(stream.fileno(),msvcrt.LK_UNLCK,1)
            else: fcntl.flock(stream,fcntl.LOCK_UN)


def skills_source_files(root):
    package = root / 'SKILLS'
    if not os.path.lexists(package):
        return []

    pack_bytes = nodes = 0

    def checked_files(path):
        nonlocal pack_bytes, nodes
        nodes += 1
        if nodes > 1122:
            raise ValueError('Candidate Skills package entry count exceeds limit')
        details = path.lstat()
        if stat.S_ISLNK(details.st_mode) or getattr(details, 'st_file_attributes', 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT:
            raise ValueError('Candidate Skills package cannot contain links or reparse points')
        relative = path.relative_to(package)
        if len(relative.parts) > 5 or any(part.startswith('.') for part in relative.parts):
            raise ValueError('Candidate Skills package path is invalid')
        if stat.S_ISDIR(details.st_mode):
            entries = list(islice(path.iterdir(), 34))
            if len(entries) > 33:
                raise ValueError('Candidate Skills package entry count exceeds limit')
            for entry in sorted(entries):
                yield from checked_files(entry)
        elif stat.S_ISREG(details.st_mode) and path != package:
            if path.suffix not in {'.md', '.txt', '.json', '.csv', '.tsv', '.png', '.jpg', '.jpeg'}:
                raise ValueError('Candidate Skills package file type is invalid')
            maximum = 256 * 1024 if relative.as_posix() == 'manifest.json' else 512 * 1024
            pack_bytes += details.st_size
            if not 0 < details.st_size <= maximum or pack_bytes > 9 * 1024 * 1024:
                raise ValueError('Candidate Skills file or total size exceeds limit')
            yield relative
        else:
            raise ValueError('Candidate Skills package contains an invalid entry')

    files = set(checked_files(package))
    manifest = Path('manifest.json')
    if manifest not in files:
        raise ValueError('Candidate Skills manifest is missing')
    try:
        entries = read(package / manifest)['skills']
        declared = {f'{name}/{path}' for name, entry in entries.items() for path in entry['files']}
    except (ValueError, KeyError, TypeError, AttributeError, RecursionError):
        raise ValueError('Candidate Skills manifest is invalid') from None
    if {path.as_posix() for path in files - {manifest}} != declared:
        raise ValueError('Candidate Skills files must match the manifest')
    return [Path('SKILLS') / path for path in sorted(files)]


def source_files(root=ROOT):
    roots=['backend/app','backend/alembic','frontend/dist','infra/api','script/release','third_party']
    result=[]
    for name in roots:
        for path in sorted((root/name).rglob('*')):
            relative=path.relative_to(root)
            if path.is_symlink(): raise ValueError('Candidate cannot contain symlinks')
            if path.is_file() and not any(part.startswith('.env') or part in {'__pycache__','data','backups','private','tests','node_modules','.git'} for part in relative.parts) and path.suffix not in {'.pyc','.pyo','.pem','.key'}:
                result.append(relative)
    result.extend(skills_source_files(root))
    single_files=['backend/requirements.txt','backend/requirements-bio.lock.txt','backend/requirements-bio-insights.lock.txt',
                  'backend/alembic.ini','compose.release.yml','compose.release.bio.yml','infra/pdf/renderer.py','infra/pdf/update_fields.py']
    result.extend(Path(name) for name in single_files if (root/name).is_file())
    return sorted(result)


def file_manifest(root):
    result=[]
    for path in sorted(root.rglob('*')):
        if path.is_symlink(): raise ValueError('Symlink unsupported')
        if path.is_file(): result.append(dict(path=path.relative_to(root).as_posix(),bytes=path.stat().st_size,sha256=sha(path)))
    return result


def validate_files(root, entries):
    names=set()
    for entry in entries:
        name=entry['path']; relative=PurePosixPath(name)
        if (not name or name in names or relative.is_absolute() or '..' in relative.parts or '\\' in name or ':' in name
            or relative.as_posix()!=name or any((root/Path(*relative.parts[:i])).is_symlink() for i in range(1,len(relative.parts)+1))):
            raise ValueError('Unsafe manifest path')
        path=root/name; names.add(name)
        if not path.is_file() or path.stat().st_size!=entry['bytes'] or sha(path)!=entry['sha256']: raise ValueError('Manifest bytes differ')
    if {entry['path'] for entry in file_manifest(root)}!=names: raise ValueError('Unexpected files in snapshot')


def candidate(path):
    path=Path(path).resolve(); value=read(path)
    if not IMAGE_ID.fullmatch(value.get('image','')): raise ValueError('Candidate requires immutable full image ID')
    if sha(path.parent/'source-manifest.json')!=value.get('source_manifest_sha256'): raise ValueError('Candidate manifest mismatch')
    inspected=json.loads(docker(['image','inspect',value['image'],'--format','{"Id":{{json .Id}},"Labels":{{json .Config.Labels}}}']))
    if inspected['Id']!=value['image']: raise ValueError('Candidate image missing')
    if (inspected.get('Labels') or {}).get('io.paperassist.source-manifest')!=value['source_manifest_sha256']: raise ValueError('Image source manifest binding differs')
    value['receipt']=str(path)
    candidate_compose(value)
    return value


def preflight(fonts, *, base_image=BASE, renderer_image=RENDERER):
    if not IMAGE_ID.fullmatch(base_image) or not IMAGE_ID.fullmatch(renderer_image):
        raise ValueError('Base and renderer each require an immutable full image ID')
    system=json.loads(docker(['info','--format','{{json .}}'],timeout=20))
    if system['OSType']!='linux' or system['NCPU']<4 or system['MemTotal']<7*1024**3: raise ValueError('Linux Docker requires at least 4 CPU / 7 GiB for this bounded stack')
    refs={'base':base_image,'postgres':POSTGRES,'broker':BROKER,'renderer':renderer_image}
    images={name:docker(['image','inspect',ref,'--format','{{.Id}}'],timeout=15).strip() for name,ref in refs.items()}
    if images['base']!=base_image or images['renderer']!=renderer_image: raise ValueError('Local image identity differs')
    renderer_config=json.loads(docker(['image','inspect',renderer_image,'--format',
        '{"Entrypoint":{{json .Config.Entrypoint}},"Cmd":{{json .Config.Cmd}},'
        '"WorkingDir":{{json .Config.WorkingDir}},"User":{{json .Config.User}}}'],timeout=15))
    if (renderer_config['Entrypoint'] not in (None,[]) or renderer_config['Cmd']!=['python','/app/renderer.py']
            or renderer_config['WorkingDir']!='/app' or renderer_config['User'] not in ('renderer','10002','10002:10002')):
        raise ValueError('Renderer service configuration differs')
    fonts=fonts.resolve()
    missing=[name for name in FONTS if not (fonts/name).is_file()]
    if missing or not (ROOT/'frontend/dist/index.html').is_file(): raise ValueError('Local frontend dist or required fonts missing')
    base_probe='''import os, runpy, sys
print(f'{os.getuid()}:{os.getgid()}')
sys.argv = ['release_entry.py', 'requirements']
runpy.run_path(sys.argv[0], run_name='__main__')
'''
    checked=docker(['run','--rm','--pull=never','--network=none','--name','pa-release-requirements-'+uuid4().hex[:12],
                    '--user','paperassist','--workdir','/releaseapp',
                    '--mount',f'type=bind,source={ROOT / "backend/requirements.txt"},target=/releaseapp/requirements.txt,readonly',
                    '--mount',f'type=bind,source={ROOT / "infra/api/release_entry.py"},target=/releaseapp/release_entry.py,readonly',
                    base_image,'python','-c',base_probe],timeout=30)
    base_user,_,requirements=checked.partition('\n')
    if base_user!='10001:10001': raise ValueError('Base paperassist UID and GID differ')
    renderer_sources={name:sha(ROOT/relative) for name,relative in RENDERER_FILES.items()}
    mounts=[argument for name in FONTS for argument in ('--mount',
            f'type=bind,source={fonts/name},target=/usr/local/share/fonts/paperassist/{name},readonly')]
    probe='''import hashlib, json, os, sys
from pathlib import Path

if os.getuid() != 10002 or os.getgid() == 0:
    raise SystemExit('Renderer process identity differs')

for name, digest in json.loads(sys.argv[1]).items():
    if hashlib.sha256(Path(name).read_bytes()).hexdigest() != digest:
        raise SystemExit('Renderer source differs')

import renderer
print(renderer.verify_environment()['contract_version'])
'''
    renderer_contract=docker(['run','--rm','--pull=never','--network=none','--read-only','--cap-drop','ALL',
                              '--security-opt','no-new-privileges','--tmpfs','/tmp:size=512m,mode=1777',
                              *mounts,renderer_image,'python','-c',probe,json.dumps(renderer_sources)],timeout=30).strip()
    if renderer_contract!=read(ROOT/RENDERER_FILES['renderer-lock.json'])['contract_version']:
        raise ValueError('Renderer runtime contract differs')
    return dict(at=utc(),images=images,cpus=system['NCPU'],memory_bytes=system['MemTotal'],font_count=len(FONTS),
                requirements=json.loads(requirements),base_user=base_user,
                renderer=dict(contract=renderer_contract,source_sha256=renderer_sources),network_calls=0)


def copy_candidate_source(source, target):
    # This text lock is LF in Git; Windows checkouts can contain CRLF.
    # The base bio lock has hash-bound CRLF bytes and is copied verbatim.
    if source.name == 'requirements-bio-insights.lock.txt':
        target.write_bytes(source.read_bytes().replace(b'\r\n', b'\n'))
    else:
        shutil.copyfile(source, target)


def build(fonts, *, base_image=BASE, renderer_image=RENDERER):
    receipt=preflight(fonts,base_image=base_image,renderer_image=renderer_image)
    directory=RUNTIME/'candidates'/uuid4().hex; context=directory/'context'; context.mkdir(parents=True)
    for relative in source_files():
        source=ROOT/relative; target=context/relative; target.parent.mkdir(parents=True,exist_ok=True); copy_candidate_source(source,target)
    if {name:sha(context/relative) for name,relative in RENDERER_FILES.items()}!=receipt['renderer']['source_sha256']:
        raise ValueError('Renderer source changed during preflight')
    frozen_compose=context/'compose.release.yml'
    template=frozen_compose.read_text(encoding='utf-8')
    if template.count(RENDERER_TEMPLATE)!=1: raise ValueError('Renderer image template differs')
    frozen_compose.write_text(template.replace(RENDERER_TEMPLATE,RENDERER_TEMPLATE.replace('${RELEASE_RENDERER_IMAGE}',renderer_image)),encoding='utf-8',newline='\n')
    atomic(context/'input-images.json',receipt['images'])
    atomic(directory/'source-manifest.json',file_manifest(context)); shutil.copyfile(directory/'source-manifest.json',context/'source-manifest.json')
    tag='paperassist-release:'+directory.name
    base_tag='paperassist-offline-base:'+base_image.split(':')[1]
    docker(['tag',base_image,base_tag])
    builder=docker(['context','show']).strip()
    description=docker(['buildx','inspect',builder])
    if not re.search(r'^Driver:\s+docker\s*$',description,re.M): raise ValueError('Offline build requires the current context Docker driver')
    docker(['build','--builder',builder,'--pull=false','--network=none','--build-arg','BASE_IMAGE='+base_tag,'--build-arg','SOURCE_MANIFEST_SHA256='+sha(directory/'source-manifest.json'),'--file',str(context/'infra/api/Dockerfile'),'--tag',tag,str(context)],timeout=600)
    image=docker(['image','inspect',tag,'--format','{{.Id}}']).strip()
    value=dict(image=image,source_manifest_sha256=sha(directory/'source-manifest.json'),created_at=utc(),preflight=receipt)
    atomic(directory/'candidate.json',value)
    return str(directory/'candidate.json')


def binding(state): return dict(schema_version=1,namespace=state['namespace'],environment='production',database_schema='public')


def maintenance(state, mode):
    if mode not in ('normal','maintenance'): raise ValueError('Invalid maintenance mode')
    path=Path(state['directory'])/'control/maintenance.json'; expected=binding(state)
    if path.exists() and any(read(path).get(key)!=value for key,value in expected.items()): raise ValueError('Maintenance binding differs')
    atomic(path,dict(expected,mode=mode,updated_at=utc(),retry_after_seconds=30))


def create(namespace,candidate_path,port,fonts,*,restore_pending=False):
    if not 1024<=port<=65535: raise ValueError('Explicit unprivileged HTTPS port required')
    value=candidate(candidate_path); validate_namespace(namespace)
    project='pa-release-'+namespace
    named_resources(project,fresh=True)
    if docker(['ps','-aq','--filter','label=com.docker.compose.project='+project]).strip() or docker(['volume','ls','-q','--filter','label=com.docker.compose.project='+project]).strip() or docker(['network','ls','-q','--filter','label=com.docker.compose.project='+project]).strip():
        raise ValueError('Fresh Docker target already exists')
    directory=new_directory(namespace)
    for name in ['private','tls','control','assets','backups']: (directory/name).mkdir()
    state=dict(namespace=namespace,project=project,directory=str(directory),root=str(ROOT),candidate=value,port=port,fonts=str(fonts.resolve()),initialized=False,created_at=utc())
    if restore_pending: state['restore_pending']=True
    runtime_password=secrets.token_hex(32); owner_password=secrets.token_hex(32); broker_password=secrets.token_hex(32)
    private_files={'database-url':f'postgresql+psycopg://paperassist_runtime:{runtime_password}@db:5432/paperassist_system',
                   'migration-url':f'postgresql+psycopg://paperassist_owner:{owner_password}@db:5432/paperassist_system',
                   'postgres-password':secrets.token_hex(32),'runtime-password':runtime_password,'owner-password':owner_password,
                   'broker-url':f'amqp://paperassist:{broker_password}@broker:5672/paperassist_release_{namespace}',
                   'rabbitmq.conf':f'default_user = paperassist\ndefault_pass = {broker_password}\ndefault_vhost = paperassist_release_{namespace}\n'}
    for name,value in private_files.items(): atomic(directory/'private'/name,value)
    maintenance(state,'maintenance'); save(state)
    docker(['run','--pull=never','--network=none','--name',project+'-tls-'+uuid4().hex[:8],'--user','0',
            '--mount',f'type=bind,source={directory / "tls"},target=/run/tls',state['candidate']['image'],'python','release_entry.py','tls'],timeout=30)
    compose(state,['config','--quiet'])
    return state


def operator(state, action, *, migration=False, extra=None, timeout=120, containers=None):
    candidate_compose(state['candidate'])
    if migration:
        return compose(state,['run','--no-deps','-T','--pull','never','migration','python','release_entry.py',action,*(extra or [])],timeout=timeout)
    if action not in {'check','drain','fingerprint','collect'} or extra: raise ValueError('Unsupported collector action')
    rows=[item for item in (owned(state) if containers is None else containers) if item['service']=='collector' and item['image']==state['candidate']['image']]
    if len(rows)>1: raise ValueError('Multiple collectors for candidate')
    if rows:
        identity=rows[0]['id']
        if not rows[0]['state']['Running']: docker(['start',identity],timeout=30)
    else:
        identity=compose(state,['run','-d','--no-deps','--pull','never','--name',state['project']+'-collector-'+state['candidate']['image'].split(':')[1][:12],'collector','python','-c','import signal; signal.signal(signal.SIGTERM, lambda *_: exit(0)); signal.pause()'],timeout=30).strip()
    return docker(['exec',identity,'python','release_entry.py',action],timeout=timeout)


def stop_collector(state):
    ids=[item['id'] for item in owned(state) if item['service']=='collector' and item['state']['Running']]
    if ids: docker(['stop','-t','10',*ids],timeout=30)
    require_stopped(state,{'collector'})


def bootstrap(state):
    if state['initialized']: raise ValueError('Initialization target already used')
    compose(state,['up','-d','--pull','never','--no-build','--wait','--wait-timeout','120','db','broker'],timeout=150)
    directory=Path(state['directory'])/'private'
    runtime_password=(directory/'runtime-password').read_text(); owner_password=(directory/'owner-password').read_text()
    if not all(re.fullmatch('[0-9a-f]{64}',value) for value in [runtime_password,owner_password]): raise ValueError('Private role material invalid')
    sql=f"""CREATE ROLE paperassist_owner LOGIN PASSWORD '{owner_password}';
CREATE ROLE paperassist_runtime LOGIN PASSWORD '{runtime_password}';
ALTER DATABASE paperassist_system OWNER TO paperassist_owner;
REVOKE ALL ON DATABASE paperassist_system FROM PUBLIC;
GRANT CONNECT ON DATABASE paperassist_system TO paperassist_runtime;
ALTER SCHEMA public OWNER TO paperassist_owner;
REVOKE ALL ON SCHEMA public FROM PUBLIC;
"""
    compose(state,['exec','-T','db','psql','-X','-v','ON_ERROR_STOP=1','-U','postgres','-d','paperassist_system'],input_text=sql)
    state['initialized']=True; state['schema_ready']=False; save(state)


def initialize(state,revision='head'):
    require_complete_restore(state)
    bootstrap(state)
    operator(state,'migrate',migration=True,extra=['--revision',revision],timeout=300)
    state['schema_ready']=revision=='head'; state['revision']=revision; save(state)
    if revision=='head': operator(state,'check')


def resume_migration(state,path,revision):
    require_complete_restore(state)
    if not state.get('initialized') or state.get('schema_ready'): raise ValueError('Resume requires bootstrapped incomplete target')
    if read(Path(state['directory'])/'control/maintenance.json').get('mode')!='maintenance': raise ValueError('Maintenance required')
    require_stopped(state,{'api','worker','dispatcher','collector'})
    selected=candidate(path); previous=state['candidate']; state['candidate']=selected; save(state)
    operator(state,'migrate',migration=True,extra=['--revision',revision],timeout=300)
    if revision=='head': operator(state,'check')
    state['schema_ready']=revision=='head'; state['revision']=revision; save(state)
    atomic(Path(state['directory'])/('resume-'+uuid4().hex+'.json'),dict(at=utc(),previous=previous,selected=selected,revision=revision))


def up(state):
    require_complete_restore(state)
    if not state.get('schema_ready'): raise ValueError('Explicit forward migration/check required before service startup')
    operator(state,'check')
    compose(state,['up','-d','--pull','never','--no-build','--wait','--wait-timeout','120','renderer','worker','dispatcher','api'],timeout=150)


def sample(state):
    observations=dict(binding(state),observed_at=utc(),services={},worker_startup_id=None,external_limits=None)
    control=Path(state['directory'])/'control'; startup=control/'worker-startup.json'
    before=read(startup) if startup.exists() else None
    containers=owned(state)
    worker_ids=[item['id'] for item in containers if item['service']=='worker' and item['state']['Running']]
    def probe(key, command):
        rows=[item for item in containers if item['service']==key and item['state']['Running']]
        status='unavailable'
        if len(rows)==1:
            try: docker(['exec',rows[0]['id'],*command],timeout=8); status='healthy'
            except RuntimeError: pass
        return key,dict(status=status,observed_at=utc())
    probes=[('worker',['python','-m','app.workers','health','worker']),('dispatcher',['python','-m','app.workers','health','dispatch']),('broker',['rabbitmq-diagnostics','-q','ping'])]
    with ThreadPoolExecutor(max_workers=3) as pool:
        futures=[pool.submit(probe,key,command) for key,command in probes]
        observations['services']=dict(future.result() for future in futures)
    after=read(startup) if startup.exists() else None
    after_ids=docker(['ps','-q','--no-trunc','--filter','label=com.docker.compose.project='+state['project'],'--filter','label=com.docker.compose.service=worker']).split()
    if before and before==after and worker_ids==after_ids and len(worker_ids)==1 and observations['services']['worker']['status']=='healthy':
        # A receipt predating the currently running process is not effective evidence.
        worker=next(item for item in containers if item['id']==worker_ids[0])
        current=json.loads(docker(['inspect',worker['id']]))[0]
        started=datetime.fromisoformat(worker['state']['StartedAt'].replace('Z','+00:00'))
        receipt_time=datetime.fromisoformat(before['observed_at'])
        if (current['Id']==worker['id'] and current['Image']==worker['image'] and current['State']['Running']
                and current['State']['StartedAt']==worker['state']['StartedAt'] and receipt_time>=started):
            observations['worker_startup_id']=before['startup_id']
    observations['observed_at']=utc(); atomic(control/'observations.json',observations)
    operator(state,'collect',timeout=8,containers=containers)
    return read(control/'status.json')


def task_counts(state): return json.loads(operator(state,'drain',timeout=30))


def quiesce(state, timeout=180):
    maintenance(state,'maintenance')
    compose(state,['stop','-t','120','api'],timeout=140)
    require_stopped(state,{'api'})
    deadline=time.monotonic()+timeout
    while any(task_counts(state).values()):
        if time.monotonic()>=deadline: raise ValueError('Tasks did not drain; maintenance retained, no snapshot taken')
        time.sleep(2)
    compose(state,['stop','-t','120','dispatcher','worker'],timeout=140)
    require_stopped(state,{'api','dispatcher','worker'})
    if any(task_counts(state).values()): raise ValueError('Tasks changed after final stop; no snapshot taken')
    stop_collector(state)


def prepared_research_assets(state, snapshot=None):
    arguments=['run','--rm','--no-deps','-T','--pull','never']
    if snapshot is not None:
        owned_volumes=named_resources(state['project'])
        for suffix in ('research-staging','bio-staging','bio-insights-staging'):
            volume=state['project']+'_'+suffix
            if volume in owned_volumes:
                arguments+=['--volume',volume+':/'+suffix+':ro']
        arguments+=['--volume',str(snapshot)+':/backup-assets']
    arguments+=['collector','python','-B','-', 'capture' if snapshot is not None else 'verify']
    # Run maintenance against the candidate's application and read-only data
    # role. Streaming the tool also supports already-frozen candidates.
    tool=Path(__file__).with_name('backup_research.py').read_text(encoding='utf-8')
    result=json.loads(compose(state,arguments,input_text=tool,timeout=300))
    if isinstance(result,dict) and result.get('error')=='prepared_bio_unavailable':
        task=str(UUID(result['task_id']))
        volume=result['volume']
        if volume not in ('bio-staging','bio-insights-staging'):
            raise ValueError('Invalid checkpoint diagnostic')
        if snapshot is None:
            message='Restore from a backup containing the verified prepared assets.'
        else:
            message=f'Check the original {volume} volume and the referenced files against the checkpoint before retrying backup.'
        raise BioBackupIncomplete(f'Cannot verify staged outputs for biological task {task}. {message}')
    if not isinstance(result,list):
        raise ValueError('Invalid prepared asset receipt')
    return result


class BioBackupIncomplete(ValueError):
    """Safe operator guidance containing only a validated task UUID and volume role."""


def backup(state):
    require_complete_restore(state)
    quiesce(state)
    directory=Path(state['directory'])/'backups'/uuid4().hex; directory.mkdir()
    before=json.loads(operator(state,'fingerprint'))
    stop_collector(state)
    archive='/backups/'+directory.name+'/database.dump'
    compose(state,['exec','-T','db','pg_dump','-U','postgres','-d','paperassist_system','--format=custom','--no-owner','--no-privileges','--schema=public','--file',archive],timeout=180)
    live_assets=Path(state['directory'])/'assets'; snapshot=directory/'assets'
    shutil.copytree(live_assets,snapshot)
    originals=file_manifest(snapshot)
    prepared=prepared_research_assets(state,snapshot)
    assets=sorted([*originals,*prepared],key=lambda entry:entry['path'])
    after=json.loads(operator(state,'fingerprint'))
    stop_collector(state)
    if before!=after: raise ValueError('Database changed across snapshot; retain failed evidence')
    validate_files(live_assets,originals)
    validate_files(snapshot,assets)
    shutil.copyfile(Path(state['candidate']['receipt']).parent/'source-manifest.json',directory/'source-manifest.json')
    value=dict(format_version=1,namespace=state['namespace'],database_schema='public',candidate=state['candidate'],
               created_at=utc(),quiescence='api_graceful_stop_tasks_zero_executors_stopped',database_sha256=sha(directory/'database.dump'),
               source_manifest_sha256=sha(directory/'source-manifest.json'),assets=assets,
               prepared_research_assets=[entry for entry in prepared if not entry['path'].startswith('bio-')],
               prepared_bio_assets=[entry for entry in prepared if entry['path'].startswith('bio-')],
               fingerprint=before,retention='retain_all')
    atomic(directory/'backup.json',value); atomic(directory/'backup.sha256',sha(directory/'backup.json'))
    return str(directory)


def validate_backup(path, selected):
    path=Path(path).resolve(); value=read(path/'backup.json')
    if (sha(path/'backup.json')!=(path/'backup.sha256').read_text() or sha(path/'database.dump')!=value['database_sha256']
        or sha(path/'source-manifest.json')!=value['source_manifest_sha256'] or selected['image']!=value['candidate']['image']
        or selected['source_manifest_sha256']!=value['source_manifest_sha256']): raise ValueError('Backup/candidate pairing or hash mismatch')
    validate_files(path/'assets',value['assets'])
    return value


def verified_recovery_summary(verification_path):
    """Read the dates and scope proven by an existing release restore."""
    verified = read(verification_path)
    source = Path(verified['backup']).resolve()
    manifest = source / 'backup.json'
    backup = read(manifest)
    restored = read(Path(verified['restore_receipt']))
    if (source.parent != verification_path.parent / 'backups'
            or Path(restored['source_backup']).resolve() != source
            or not (verified['source'] == restored['source_namespace'] == backup['namespace'])
            or restored['target_namespace'] != verified['restored_namespace']
            or restored['database_and_assets_verified'] is not True
            or not (verified['manifest_sha256'] == sha(manifest) == (source / 'backup.sha256').read_text().strip())
            or verified['archive_sha256'] != backup['database_sha256']):
        raise ValueError('Backup and restore receipts do not match')
    counts = (len(backup['fingerprint']['tables']), len(backup['fingerprint']['sequences']), len(backup['assets']))
    if counts != (verified['tables_verified'], verified['sequences_verified'], verified['asset_files']):
        raise ValueError('Backup and restore scope differ')
    return dict(format_version=2, source_schema=backup['database_schema'], synthetic_only=False, retention=backup['retention'],
        backup=dict(status='complete', finished_at=backup['created_at'], manifest_sha256=verified['manifest_sha256'],
                    consistency_id=None, table_count=counts[0], sequence_count=counts[1], asset_count=counts[2]),
        restore=dict(status='complete', finished_at=verified['verified_at'], verification='passed', duration_seconds=None))


def publish_recovery_status(verification_path):
    verification_path = Path(verification_path).resolve()
    output = verification_path.parent / 'control/recovery-status.json'
    atomic(output, verified_recovery_summary(verification_path))
    return str(output)


def restore(namespace,backup_path,candidate_path,port,fonts):
    selected=candidate(candidate_path); source=Path(backup_path).resolve(); receipt=validate_backup(source,selected)
    state=create(namespace,candidate_path,port,fonts,restore_pending=True)
    bootstrap(state)
    directory=Path(state['directory']); retained=directory/'backups'/'restore-input'; shutil.copytree(source,retained)
    # New target has only its empty public schema. Exclude its CREATE/COMMENT TOC records.
    archive='/backups/restore-input/database.dump'
    listing=compose(state,['exec','-T','db','pg_restore','--list',archive])
    kept=[]
    for line in listing.splitlines():
        if re.search(r' SCHEMA - public | COMMENT - SCHEMA public ',line): continue
        kept.append(line)
    atomic(retained/'restore.list','\n'.join(kept)+'\n')
    compose(state,['exec','-T','db','pg_restore','-U','postgres','-d','paperassist_system','--role=paperassist_owner','--exit-on-error','--no-owner','--no-privileges','--use-list=/backups/restore-input/restore.list',archive],timeout=180)
    shutil.copytree(source/'assets',directory/'assets',dirs_exist_ok=True)
    # upgrade(head) also grants the exact runtime metadata allowlist on restored objects.
    operator(state,'migrate',migration=True,timeout=300); operator(state,'check')
    observed=json.loads(operator(state,'fingerprint'))
    if observed!=receipt['fingerprint']: raise ValueError('Restored database fingerprint differs')
    validate_files(directory/'assets',receipt['assets'])
    prepared_research_assets(state)
    atomic(directory/'restore-receipt.json',dict(at=utc(),source_backup=str(source),source_namespace=receipt['namespace'],
        target_namespace=namespace,database_and_assets_verified=True,prepared_research_verified=True,prepared_bio_verified=True,
        candidate_image=selected['image']))
    state.pop('restore_pending')
    state['schema_ready']=True; state['revision']='head'; save(state)
    return state


def switch(state,path):
    require_complete_restore(state)
    mode=read(Path(state['directory'])/'control/maintenance.json')
    if mode.get('mode')!='maintenance': raise ValueError('Explicit maintenance window required for candidate switch')
    selected=candidate(path)
    if state.get('schema_ready'): quiesce(state)
    else: require_stopped(state,{'api','worker','dispatcher','collector'})
    previous=state['candidate']; state['candidate']=selected
    # A failed switch keeps the selected image and maintenance intent for diagnosis.
    save(state); operator(state,'migrate',migration=True,timeout=300); operator(state,'check')
    state['schema_ready']=True; state['revision']='head'; save(state)
    atomic(Path(state['directory'])/('switch-'+uuid4().hex+'.json'),dict(at=utc(),previous=previous,selected=selected,forward_migration_verified=True))


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('action',choices=['preflight','build','create','init','resume-migration','up','status','sample','watch','maintenance','backup','restore','recovery-status','switch','stop'])
    parser.add_argument('--namespace'); parser.add_argument('--candidate'); parser.add_argument('--backup')
    parser.add_argument('--verification',type=Path,help='Existing baseline restore verification JSON for recovery-status')
    parser.add_argument('--port',type=int); parser.add_argument('--fonts',type=Path,default=Path('C:/Windows/Fonts'))
    parser.add_argument('--base-image'); parser.add_argument('--renderer-image')
    parser.add_argument('--mode',choices=['normal','maintenance']); parser.add_argument('--revision',choices=['head','0052_admin_configurations'],default='head')
    args=parser.parse_args()
    try:
        if args.action in ('preflight','build'):
            action=preflight if args.action=='preflight' else build
            result=action(args.fonts,base_image=args.base_image if args.base_image is not None else BASE,
                          renderer_image=args.renderer_image if args.renderer_image is not None else RENDERER)
        elif args.base_image is not None or args.renderer_image is not None:
            raise ValueError('Image selection is only available for preflight and build')
        elif args.action=='recovery-status':
            if not args.verification: raise ValueError('existing verification receipt required')
            result={'recovery_status':publish_recovery_status(args.verification)}
        elif args.action in ('create','restore'):
            if not args.namespace or not args.candidate or args.port is None: raise ValueError('namespace, candidate and port required')
            if args.action=='restore':
                if not args.backup: raise ValueError('backup required')
                state=restore(args.namespace,args.backup,args.candidate,args.port,args.fonts)
            else: state=create(args.namespace,args.candidate,args.port,args.fonts)
            result=dict(namespace=state['namespace'],directory=state['directory'])
        else:
            if not args.namespace: raise ValueError('namespace required')
            state=load(args.namespace,verify_resources=args.action not in ('sample','watch'))
            if args.action=='watch':
                while True:
                    started=time.monotonic()
                    try:
                        with operation(state): sample(load(args.namespace,verify_resources=False))
                    except (OSError,RuntimeError,ValueError): print('Sample unavailable; retained receipt will become unknown after 45 seconds.',flush=True)
                    time.sleep(max(0,15-(time.monotonic()-started)))
            with operation(state):
                if args.action=='init': initialize(state,args.revision); result={'initialized':True,'revision':args.revision}
                elif args.action=='resume-migration': resume_migration(state,args.candidate,args.revision); result={'resumed':True,'revision':args.revision}
                elif args.action=='up': up(state); result={'started':True,'maintenance_unchanged':True}
                elif args.action=='sample': result=sample(state)
                elif args.action=='status': result={'containers':owned(state),'maintenance':read(Path(state['directory'])/'control/maintenance.json')}
                elif args.action=='maintenance': maintenance(state,args.mode); result={'mode':args.mode}
                elif args.action=='backup': result={'backup':backup(state)}
                elif args.action=='switch': switch(state,args.candidate); result={'switched':True,'maintenance_unchanged':True}
                elif args.action=='stop': compose(state,['stop','-t','120'],timeout=180); stop_collector(state); result={'stopped':True,'retention':'retain_all'}
        print(json.dumps(result,ensure_ascii=False,indent=2)); return 0
    except KeyboardInterrupt: return 130
    except BioBackupIncomplete as exc:
        print(str(exc),file=sys.stderr); return 1
    except (ValueError,RuntimeError,OSError,KeyError,TypeError,subprocess.SubprocessError):
        print('Release operation failed; isolated target/evidence retained. Verify explicit arguments, local images, ownership, hashes and private service diagnostics. No credentials are printed.',file=sys.stderr)
        return 1


if __name__=='__main__': raise SystemExit(main())

"""Patch an installed native-v4 image using already installed host dependencies."""
from pathlib import Path
import hashlib, json, re, shutil, tempfile
import demo as d

def compile_patch(root):
    d.context(root,live=True)
    (root/'backend').symlink_to('app',target_is_directory=True)
    out=root/'patch'
    out.mkdir()
    for app,src in [('app','backend'),('ui','frontend')]:
        deps=d.repo/src/'node_modules'
        d.ensure(deps.is_dir(),'Missing local dependencies: '+src)
        (root/app/'node_modules').symlink_to(deps,target_is_directory=True)
        d.run('npm','--prefix',str(root/app),'run','build')
        shutil.copytree(root/app/'dist',out/app/'dist')
    for name in ['gateway.cjs','smoke.cjs','publish.cjs','live-graph.cjs']:
        shutil.copy(root/name,out/'app'/name)
    for p in out.rglob('*'):
        p.chmod(0o755 if p.is_dir() else 0o644)
    digest=hashlib.sha256()
    for p in sorted(out.rglob('*')):
        if p.is_file():
            digest.update(str(p.relative_to(out)).encode())
            digest.update(p.read_bytes())
    return out,digest.hexdigest()

def fix(cfg):
    d.ensure(d.live_policy and re.fullmatch('v2live[0-9a-f]{12}',d.project) and (d.home/'native-v4').exists(),'Expected installed native-v4')
    d.ensure(shutil.disk_usage('/').free>256*1024**2,'Less than 256 MiB available on /')
    d.up('pg')
    d.ensure(d.sql("SELECT current_database()")=='demo','Unexpected database')
    print('PostgreSQL V2 reachable. Videos:',d.sql('SELECT count(*) FROM social_contents'))
    d.ensure(d.sql("SELECT count(*) FROM execution_entity WHERE status IN ('running','new','waiting')",'engine')=='0','An execution is still active. No changes made.')
    d.ensure(d.sql("SELECT count(*) FROM ai_tasks_v2 WHERE state='PROCESSING' AND \"leaseUntil\" > NOW()")=='0','Active Gemini job')
    d.ensure(d.sql("SELECT count(*) FROM collection_runs WHERE status='RUNNING'")=='0','Active collection')
    tag=d.project+':local'
    previous=d.docker('image','inspect',tag,'--format','{{.Id}}',read=True).strip()
    with tempfile.TemporaryDirectory() as tmp:
        out,digest=compile_patch(Path(tmp))
        label='local.lowcode.v2.patch'
        current=d.docker('image','inspect',tag,'--format','{{index .Config.Labels "'+label+'"}}',read=True).strip()
        if current!=digest:
            (out/'Dockerfile').write_text(f'FROM {tag}\nCOPY app/ /app/\nCOPY ui/ /ui/\nLABEL {label}="{digest}"\n')
            d.docker('build','--pull=false','-t',tag,str(out))
    try:
        d.compose('up','-d','--no-deps','--wait','--wait-timeout','120','gateway','app')
    except Exception:
        d.docker('image','tag',previous,tag)
        d.compose('up','-d','--no-deps','--wait','gateway','app')
        raise
    d.up('engine','edge')
    print('WF03:',d.sql("SELECT state,count(*) FROM ai_tasks_v2 WHERE workflow='WF03' GROUP BY state"))
    d.compose('exec','-T','app','node','publish.cjs','--wf03-review',data=(d.home/'owner.password').read_text())
    print('V2 updated. Local web mode:',cfg.get('localWeb',False))

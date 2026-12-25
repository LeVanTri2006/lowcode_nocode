#!/usr/bin/env python3
"""Local V2 DEMO only. Never load .env, connect to external services or remove volumes."""
import base64, fcntl, hashlib, json, os, secrets, shutil, socket, subprocess, sys, tempfile, time
from pathlib import Path
from urllib.request import build_opener, ProxyHandler
from context import context, here, repo

live_policy=None
os.umask(0o077)
home=Path.home()/'.local/state/lowcode-v2-demo'
env={k:v for k,v in os.environ.items() if not k.startswith(('COMPOSE_', 'DOCKER_HOST','DOCKER_CONTEXT','DOCKER_CONFIG','DOCKER_TLS','DOCKER_CERT'))}
env['COMPOSE_DISABLE_ENV_FILE']='1'
def run(*args,read=False,data=None):
    return subprocess.run(args,cwd=home if home.is_dir() else here,env=env,input=data,stdout=subprocess.PIPE if read else None,
                          check=True,text=True).stdout
def docker(*args,**kw):
    return run('docker',*args,**kw)
def compose(*args,**kw):
    return docker('compose','--env-file','/dev/null','-p',project,'-f','demo.json',*args,**kw)
def save(name,value):
    with (home/name).open('x') as f:f.write(value)
def owner_email():
    path=home/'owner.email'
    return path.read_text().strip() if path.exists() else 'owner@example.com'
def operator_user():
    path=home/'app.env'
    if path.exists():
        for line in path.read_text().splitlines():
            if line.startswith('AUTH_USERNAME='):
                return line.split('=',1)[1].strip() or 'demo'
    return 'demo'
def publish(*args):
    # Use the host publisher even with a pre-upgrade Docker image.
    compose('exec','-T','app','node','-e',(here/'publish.cjs').read_text(),'publish.cjs',*args,
            data=json.dumps(dict(email=owner_email(),password=(home/'owner.password').read_text().strip())))
def port():
    with socket.socket() as s:
        s.bind(('127.0.0.1',0))
        return s.getsockname()[1]
def config(project,web,editor):
    cfg=live_policy(project=='v2offline') if live_policy else None
    vps=bool(cfg and cfg.get('vps'))
    secret=lambda:secrets.token_hex(32)
    pw='Demo9!'+secrets.token_hex(12)
    db,hook,token=secret(),secret(),secret()
    salt=secrets.token_bytes(16)
    b64=lambda raw:base64.urlsafe_b64encode(raw).decode().rstrip('=')
    auth='scrypt$16384$8$1$'+b64(salt)+'$'+b64(hashlib.scrypt(pw.encode(),salt=salt,n=16384,r=8,p=1,dklen=64))
    save('operator.password',pw)
    save('owner.password','Demo9!'+secrets.token_hex(12))
    if not cfg:
        save('pilot.disabled.json',json.dumps(dict(enabled=False,channelId='',maxChannels=1,
        youtubeRequestCap=3,geminiRequestCap=6,automaticRetry=False,derivedApproved=False,
        retentionApproved=False,youtubeKeyFile='pilot.youtube.key',geminiKeyFile='pilot.gemini.key',
        model='gemini-3.5-flash-lite',database='pilot_raw_separate'),indent=2))
    def service(name,image,values,health=None,**extra):
        save(name+'.env',''.join(k+'='+v+'\n' for k,v in values.items()))
        s=dict(image=image,container_name=project+'-'+name,networks=['core'],
               env_file=[dict(path='./'+name+'.env',format='raw')])
        if vps:s.update(restart='unless-stopped',logging=dict(driver='json-file',options={'max-size':'10m','max-file':'3'}))
        s.update(extra)
        if health:s['healthcheck']=dict(test=['CMD',*health],interval='4s',timeout='5s',retries=35)
        return s
    def probe(port,path):
        return ['node','-e',f"fetch('http://127.0.0.1:{port}/{path}').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
    dbservice=service('pg','postgres:17',dict(POSTGRES_DB='demo',POSTGRES_PASSWORD=db),
        ['pg_isready','-h','127.0.0.1','-U','postgres','-d','demo'],volumes=['db:/var/lib/postgresql/data'])
    engine=service('engine','docker.n8n.io/n8nio/n8n:2.44.6',dict(DB_TYPE='postgresdb',DB_POSTGRESDB_HOST='pg',
        DB_POSTGRESDB_DATABASE='engine',DB_POSTGRESDB_USER='postgres',DB_POSTGRESDB_PASSWORD=db,
        N8N_ENCRYPTION_KEY=secret(),N8N_DIAGNOSTICS_ENABLED='false',N8N_VERSION_NOTIFICATIONS_ENABLED='false',
        N8N_TEMPLATES_ENABLED='false',N8N_PERSONALIZATION_ENABLED='false',N8N_SECURE_COOKIE='false',
        N8N_EDITOR_BASE_URL=f'http://127.0.0.1:{editor}',N8N_PROXY_HOPS='1'),
        probe(5678,'healthz/readiness'),volumes=['n8n:/home/node/.n8n'],depends_on={'pg':{'condition':'service_healthy'}})
    settings=dict(DATABASE_URL=f'postgresql://postgres:{db}@pg/demo',AUTH_USERNAME='demo',AUTH_PASSWORD_HASH=auth,
        AUTH_ROLE='operator',SESSION_SECRET=secret(),AUTH_ALLOWED_ORIGINS=f'http://localhost:{web},http://edge:8080',
        COLLECTION_SERVICE_TOKEN=token,LAB_TOKEN=token,LAB_HOOK=hook,WF01_V2_ENABLED='true',WF03_V2_ENABLED='true',
        AI_V2_LAB_ENABLED='true',ANALYTICS_V2_DEMO='true',YOUTUBE_DERIVED_METRICS_APPROVED='false',YOUTUBE_RETENTION_APPROVED='false')
    for i in [1,3,4,5,6,7,8,9,10]:
        code=f'WF{i:02}'
        prefix='N8N_'+code+('_V2' if i==3 else '')+'_WEBHOOK_'
        settings[prefix+'TOKEN']=hook
        settings[prefix+'URL']='http://engine:5678/webhook/'+{1:'wf01-v2/collect',3:'wf03-v2-labels'}.get(i,'demo-'+code.lower())
        if i==3 or i>=6:settings[code+'_V2_MODEL']='gemini-3.5-flash-lite'
    image=project+':local'
    if cfg:
        settings.update(V2_LIVE='true',AI_V2_LAB_ENABLED='false',ANALYTICS_V2_DEMO='false',
            LIVE_CHANNEL=cfg['channel'],LIVE_EXPIRES=str(cfg['expires']),
            YOUTUBE_RETENTION_APPROVED=str(cfg['retention']).lower(),
            YOUTUBE_DERIVED_METRICS_APPROVED=str(cfg['derived']).lower(),
            LIVE_GEMINI_APPROVED=str(cfg['transfer']).lower())
        if vps:settings.update(V2_VPS='true',TZ='Asia/Ho_Chi_Minh')
        for i in range(7,10 if vps else 11):
            for suffix in ['URL','TOKEN']:settings.pop(f'N8N_WF{i:02}_WEBHOOK_'+suffix)
    app=service('app',image,settings,probe(3000,'health'),command=['node','dist/index.js'],
                networks={'core':{'aliases':['wf01-backend','backend']}},depends_on={'pg':{'condition':'service_healthy'}})
    if cfg:
        (home/'keys').mkdir()
        (home/'ledger').mkdir()
        save('keys/provider.json',json.dumps(cfg))
        save('ledger/requests.jsonl','')
        provider=service('gateway',image,dict(LAB_TOKEN=token),probe(8080,'health'),
            command=['node','gateway.cjs'],networks=['core','entry'],
            user=f'{os.getuid()}:{os.getgid()}',volumes=['./keys:/keys:ro','./ledger:/ledger'])
    else:
        provider=service('fixture',image,dict(LAB_TOKEN=token),probe(8080,'health'),command=['node','fixture.cjs'])
    shutil.copy(here/'nginx.conf',home/'nginx.conf')
    edge=service('edge','nginx:alpine',{},networks=['core','entry'],volumes=['./nginx.conf:/etc/nginx/nginx.conf:ro'],
        ports=[f'127.0.0.1:{web}:8080',f'127.0.0.1:{editor}:5678'])
    save('demo.json',json.dumps(dict(services=dict(pg=dbservice,engine=engine,app=app,edge=edge,**{("gateway" if cfg else "fixture"):provider}),
        networks=dict(core=dict(internal=True),entry={}),volumes=dict(db={},n8n={})),indent=2))
    save('state.json',json.dumps(dict(project=project,web=web,editor=editor)))

def ensure(ok,message):
    if not ok: raise SystemExit(message)
def check_resources():
    # Do not attach to a similarly named container, network, volume or missing DB.
    for kind,items in [('container',['pg','app','engine','gateway' if live_policy else 'fixture','edge']),('network',['core','entry']),('volume',['n8n','db'])]:
        names=docker(kind,'ls',*(['-a'] if kind=='container' else []),'--format','{{.Names}}' if kind=='container' else '{{.Name}}',read=True).splitlines()
        for item in items:
            name=project+('-' if kind=='container' else '_')+item
            if name not in names:
                ensure(not (home/'ready').exists(),f'Missing {kind} {name}. Refusing to replace existing DEMO.')
                continue
            label='{{index .'+('Config.' if kind=='container' else '')+'Labels "com.docker.compose.project"}}'
            ensure(docker(kind,'inspect','--format',label,name,read=True).strip()==project,'Resource conflict: '+name)
    for p in (web,editor):
        with socket.socket() as s:
            s.setsockopt(socket.SOL_SOCKET,socket.SO_REUSEADDR,1)
            try:s.bind(('127.0.0.1',p))
            except OSError:
                ensure(docker('ps','--filter','name=^/'+project+'-edge$','--format','{{.Ports}}',read=True).find(f'127.0.0.1:{p}->')>=0,
                       f'Port {p} in use. Stop the conflicting service first.')
def sql(statement,db='demo'):
    return compose('exec','-T','pg','psql','-XqAt','-v','ON_ERROR_STOP=1','-U','postgres','-d',db,
                   data=statement+'\n',read=True).strip()
def up(*names):
    compose('up','-d','--wait','--wait-timeout','180','--no-recreate',*names)
def build_image(tmp):
    if live_policy:
        ensure(shutil.disk_usage('/').free>=2*1024**3,'Less than 2 GiB free on /. Skipping build. Run live.py disk.')
    docker('build','--label','local.lowcode.v2.project='+project,'-t',project+':local',tmp)

def initialize():
    # Recover an old image only before import. Keep DB and provider state intact.
    build_marker='built-readable-v2'
    if not (home/'built').exists() or (not (home/'imported').exists() and not (home/build_marker).exists()):
        with tempfile.TemporaryDirectory() as tmp:
            context(Path(tmp),live=bool(live_policy))
            build_image(tmp)
        if not (home/'built').exists():save('built','ok')
        if not (home/build_marker).exists():save(build_marker,'ok')
    up('pg')
    if not (home/'schema').exists():
        ensure(sql("SELECT count(*) FROM pg_tables WHERE schemaname='public'")=='0','DB not empty. Refusing migration.')
        ensure(sql("SELECT count(*) FROM pg_database WHERE datname='engine'")=='0','Engine DB already exists. Refusing migration.')
        migrations=[f.read_text() for f in sorted((repo/'backend/prisma/migrations').glob('*/migration.sql')) if 'init_base_tables' not in str(f)]
        sql('BEGIN;\n'+'\n'.join(migrations)+'\nCOMMIT;')
        sql('CREATE DATABASE engine;')
        save('schema','ok')
    if not (home/'imported').exists():
        with tempfile.TemporaryDirectory(dir=home) as tmp:
            os.chmod(tmp,0o755)
            # Run as the host uid. Parent is 0700, only the import mount is visible to n8n.
            compose('run','--rm','-T','--no-deps','-u',f'{os.getuid()}:{os.getgid()}','-v',tmp+':/lab','app','node','prepare.cjs','/lab')
            for file in Path(tmp).glob('*.json'):file.chmod(0o644)
            for kind,file in [('credentials','creds'),('workflow','flows')]:
                compose('run','--rm','-T','--no-deps','-v',tmp+':/lab:ro','engine','import:'+kind,'--input=/lab/'+file+'.json')
        save('imported','ok')
        if live_policy:save('native-v4','ok')
def status():
    client=build_opener(ProxyHandler({}))
    for p,path in [(web,'/health'),(web,'/'),(editor,'/healthz/readiness')]:
        for i in range(25):
            try:
                with client.open(f'http://127.0.0.1:{p}'+path,timeout=3) as r:
                    if r.status==200 and (path!='/' or b'id="root"' in r.read()):break
            except OSError:pass
            time.sleep(1)
        else:raise SystemExit(f'Health check failed on port {p}{path}. DEMO retained.')
    ensure(sql("SELECT current_database()")=='demo','Wrong database')
    if (home/'keys/provider.json').exists() and json.loads((home/'keys/provider.json').read_text()).get('vps'):
        print(f'SSH tunnel: ssh -N -L {web}:127.0.0.1:{web} -L {editor}:127.0.0.1:{editor} USER@VPS')
    print(f'DEMO web http://localhost:{web}/login ({operator_user()})\nn8n http://127.0.0.1:{editor}/ ({owner_email()})\nPrivate credentials: {home}/operator.password and owner.password')
def main():
    global project,web,editor,home
    cmd=sys.argv[1] if len(sys.argv)==2 else ''
    ensure(cmd in ['start','status','stop','check','plan'] or (live_policy and cmd in ('upgrade','permissions','repair','web-demo','disk','fix','audit','owner','gmail')),'Use start | status | stop | check | plan | upgrade | repair | fix | web-demo | disk | audit | permissions | owner | gmail | check-gemini (LIVE)')
    ensure(not live_policy or cmd!='check','Fixture check forbidden in LIVE')
    prefix='v2live' if live_policy else 'v2demo'
    if cmd=='plan':
        sandbox=tempfile.TemporaryDirectory()
        home=Path(sandbox.name)
    else:
        ensure(not os.getenv('DOCKER_HOST') and not os.getenv('DOCKER_CONTEXT'),'Use local default Docker context')
        ensure(docker('context','inspect','--format','{{.Endpoints.docker.Host}}',read=True).strip().startswith('unix://'),'Local Docker required')
        docker('version','--format','{{.Server.Version}}')
    home.mkdir(mode=0o700,parents=True,exist_ok=True)
    ensure(not home.is_symlink() and home.stat().st_uid==os.geteuid() and not home.stat().st_mode&0o077,'Unsafe state directory')
    lock=(home/'lock').open('a')
    fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
    if cmd=='plan':
        project='v2offline'
        config(project,18080,15678)
        compose('config','--quiet')
        print('Compose config OK')
        return
    if not (home/'state.json').exists():
        ensure(cmd=='start','Run start first')
        project=prefix+secrets.token_hex(6)
        web,editor=port(),port()
        while editor==web:editor=port()
        for kind in ['container','network','volume','image']:
            flags=['-a'] if kind in ['container','image'] else []
            ensure(project not in docker(kind,'ls',*flags,read=True),'Docker name collision')
        config(project,web,editor)
    data=json.loads((home/'state.json').read_text())
    project,web,editor=data['project'],data['web'],data['editor']
    ensure(__import__('re').fullmatch(prefix+r'[0-9a-f]{12}',project),'Invalid project')
    if cmd=='disk':
        from disk import review
        review(docker,project)
        return
    compose('config','--quiet')
    if cmd=='stop':
        compose('stop')
        return
    if live_policy:
        cfg=json.loads((home/'keys/provider.json').read_text())
        ensure(time.time()*1000<cfg['expires'],'Pilot expired. Stop and handle retention.')
        ensure((home/'ledger/requests.jsonl').is_file(),'Missing quota ledger')
        print('LIVE',cfg['channel'],'localWeb',cfg.get('localWeb',False),'derivedApproval',cfg['derived'],'transferApproval',cfg['transfer'],'expires',time.ctime(cfg['expires']/1000))
    if live_policy and cmd=='web-demo' and cfg.get('localWeb') is True and 'LIVE_LOCAL_WEB=true' in (home/'app.env').read_text().splitlines():
        print('Web demo already enabled. Reusing image and containers.')
        cmd='start'
    if live_policy and cmd in ('start','web-demo','upgrade','repair','permissions'):
        ensure(shutil.disk_usage('/').free>0,'Root disk full. Run python3 -B tools/v2-demo/live.py disk first.')
    check_resources()
    if cmd=='owner':
        from owner import change
        change()
        return
    if cmd=='gmail':
        from gmail import configure
        configure()
        return
    if cmd=='audit':
        status()
        print('WF | published | latest execution | status | successful executions')
        print(sql('''WITH flows AS (
          SELECT id,"activeVersionId" FROM workflow_entity
          WHERE id IN ('DemoWF01','DemoWF02','LabGeminiWF03','DemoWF04','DemoWF05',
          'LabGeminiWF06','LabGeminiWF07','LabGeminiWF08','LabGeminiWF09','LabGeminiWF10'))
          SELECT right(f.id,4),f."activeVersionId" IS NOT NULL,
            coalesce(max(e.id)::text,'-'),coalesce((array_agg(e.status ORDER BY e.id DESC))[1],'-'),
            count(*) FILTER (WHERE e.status='success')
          FROM flows f LEFT JOIN execution_entity e ON e."workflowId"=f.id
          GROUP BY f.id,f."activeVersionId" ORDER BY 1''','engine'))
        # Use the host check even if the installed image predates this command.
        compose('exec','-T','-e','V2_AUDIT=1','app','node','-e',(here/'smoke.cjs').read_text(),
                data=(home/'operator.password').read_text())
        return
    if cmd=='fix':
        from fix import fix
        fix(cfg)
    if cmd in ('permissions','repair','web-demo'):
        from upgrade import permissions,apply_permissions
        ensure((home/'native-v4').exists(),'Run upgrade first')
        if cmd in ('repair','web-demo'):
            with tempfile.TemporaryDirectory() as tmp:
                context(Path(tmp),live=True)
                build_image(tmp)
        if cmd=='web-demo':
            cfg['localWeb']=True
            print('Local web pilot until',time.ctime(cfg['expires']/1000),'— Google approval not verified. Manual runs only.')
        else:
            if cmd=='permissions':cfg['localWeb']=False
            permissions(cfg)
        up('pg')
        ensure(sql("SELECT count(*) FROM execution_entity WHERE status IN ('running','new','waiting')",'engine')=='0','Wait for n8n executions')
        ensure(sql("SELECT count(*) FROM collection_runs WHERE status='RUNNING'")=='0','Active collection')
        ensure(sql("SELECT count(*) FROM ai_tasks_v2 WHERE state='PROCESSING' AND \"leaseUntil\" > NOW()")=='0','Active Gemini job')
        apply_permissions(cfg)
        cmd='start'
    if cmd=='upgrade':
        from upgrade import upgrade
        upgrade(cfg)
        cmd='start'
    if cmd=='start':
        initialize()
        up('pg','gateway' if live_policy else 'fixture','app','engine')
        publish()
        up('edge')
        if not (home/'ready').exists():save('ready','ok')
    status()
    if live_policy:
        compose('exec','-T','app','node','-e',(here/'smoke.cjs').read_text(),data=(home/'operator.password').read_text())
    if cmd=='check':
        before=int(sql('SELECT COALESCE(max(id),0) FROM execution_entity','engine'))
        dest=home/'evidence'/str(time.time_ns())
        dest.mkdir(parents=True)
        try:
            compose('exec','-T','app','node','browser.cjs',data=(home/'operator.password').read_text())
        finally:
            compose('cp','app:/tmp/evidence/.',str(dest))
            print('Browser evidence:',dest)
        for i in range(1,11):
            name=('LabGemini' if i==3 or i>=6 else 'Demo')+f'WF{i:02}'
            row=sql(f"""SELECT id,status FROM execution_entity WHERE "workflowId"='{name}' AND id>{before} ORDER BY id DESC LIMIT 1""",'engine')
            if i>=7:
                count=sql(f"""SELECT count(*) FROM execution_entity WHERE "workflowId"='{name}' AND id>{before} AND status='success'""",'engine')
                ensure(int(count)>=2,'Expected both chained and direct executions of '+name)
            print(name,row)
            ensure(row.endswith('|success'),'Check execution in n8n')
        print('Browser checks passed. DEMO is still running.')
if __name__=='__main__':
    try:main()
    except subprocess.CalledProcessError as e:sys.exit(f'Command failed ({e.returncode}). No teardown performed.')

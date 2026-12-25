"""In-place upgrade of the existing isolated LIVE project only."""
import json, os, re, tempfile, time
from pathlib import Path
import demo as d

def permissions(cfg):
    if cfg['derived'] and cfg['transfer']:
        return
    print('Chỉ nhập tham chiếu phê duyệt đúng phạm vi. Enter giữ khóa. Không nhập API key ở đây.')
    refs=list(cfg.get('references',['','']))
    for i,(flag,label) in enumerate([('derived','Quyền phân tích và chỉ số dẫn xuất YouTube'),('transfer','Quyền chuyển dữ liệu sang Gemini')]):
        if cfg[flag]:continue
        ref=input(label+': ').strip()
        if not ref:break
        d.ensure(8<=len(ref)<=250 and not ref.startswith(('AIza','AQ.')),'Invalid reference')
        cfg[flag]=True
        refs[i]=ref
    cfg['references']=refs

def replace_private(path,value):
    with tempfile.NamedTemporaryFile(mode='w',dir=path.parent,delete=False) as f:
        f.write(value)
        f.flush()
        os.fsync(f.fileno())
    os.replace(f.name,path)

def upgrade(cfg):
    home=d.home
    d.ensure(d.live_policy and re.fullmatch('v2live[0-9a-f]{12}',d.project) and (home/'imported').exists(),'Existing LIVE only')
    d.ensure(not (home/'native-v4').exists(),'Already upgraded. Use start.')
    permissions(cfg)
    with tempfile.TemporaryDirectory() as tmp:
        d.context(Path(tmp),live=True)
        d.build_image(tmp)
    d.up('pg')
    with tempfile.TemporaryDirectory(dir=home) as tmp:
        os.chmod(tmp,0o755)
        d.compose('run','--rm','-T','--no-deps','-u',f'{os.getuid()}:{os.getgid()}','-v',tmp+':/lab','app','node','prepare.cjs','/lab')
        # Reuse existing backend and webhook credentials. Never replace a user-edited Gemini key.
        gem=[c for c in json.loads((Path(tmp)/'creds.json').read_text()) if c['type']=='googlePalmApi']
        d.ensure(len(gem)==1 and gem[0]['id']=='LiveGeminiV2','Unexpected credentials')
        (Path(tmp)/'creds.json').write_text(json.dumps(gem))
        for file in Path(tmp).glob('*.json'):file.chmod(0o644)
        d.ensure(d.sql("""SELECT count(*) FROM execution_entity WHERE status IN ('running','new','waiting')""",'engine')=='0','Wait for n8n executions to finish')
        d.ensure(d.sql("""SELECT count(*) FROM collection_runs WHERE status='RUNNING'""")=='0','Active collection')
        d.ensure(d.sql("""SELECT count(*) FROM ai_tasks_v2 WHERE state='PROCESSING'""")=='0','Active AI job')
        d.compose('stop','edge','engine','app','gateway')
        backup='engine-before-native-'+str(time.time_ns())+'.sql'
        d.save(backup,d.compose('exec','-T','pg','pg_dump','-U','postgres','-d','engine',read=True))
        print('Private n8n backup:',home/backup)
        def load(kind,file):
            d.compose('run','--rm','-T','--no-deps','-v',tmp+':/lab:ro','engine','import:'+kind,'--input=/lab/'+file+'.json')
        if d.sql("SELECT count(*) FROM credentials_entity WHERE id='LiveGeminiV2'",'engine')=='0':
            load('credentials','creds')
        load('workflow','flows')
    apply_permissions(cfg)
    d.save('native-v4','ok')

def apply_permissions(cfg):
    home=d.home
    settings=home/'app.env'
    text=settings.read_text()
    for name,flag in [('YOUTUBE_DERIVED_METRICS_APPROVED','derived'),('LIVE_GEMINI_APPROVED','transfer')]:
        text,count=re.subn('^'+name+'=(true|false)$',name+'='+str(cfg[flag]).lower(),text,flags=re.M)
        d.ensure(count==1,'Missing permission setting')
    text=re.sub(r'^LIVE_LOCAL_WEB=.*\n?', '', text,flags=re.M)
    text=text.rstrip()+'\nLIVE_LOCAL_WEB='+str(cfg.get('localWeb') is True).lower()+'\n'
    replace_private(settings,text)
    replace_private(home/'keys/provider.json',json.dumps(cfg))
    d.compose('up','-d','--wait','--wait-timeout','180','--no-deps','--force-recreate','gateway','app')

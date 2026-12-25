"""Promote the existing local V2 stack. Keep legacy DB and shared n8n untouched."""
import fcntl, json, os, re, subprocess, sys, time
from pathlib import Path
import demo

def check(*args):
    return subprocess.check_output(['docker',*args],text=True,env=demo.env).strip()

def live(cmd):
    subprocess.run([sys.executable,'-B',str(demo.here/'live.py'),cmd],check=True)

def promote():
    home=demo.home.with_name('lowcode-v2-live')
    demo.ensure((home/'ready').exists() and (home/'native-v4').exists(),'Missing installed local LIVE V2')
    demo.ensure(not home.is_symlink() and home.stat().st_uid==os.geteuid() and not home.stat().st_mode&0o077,'Unsafe state directory')
    lock=os.open(home,os.O_RDONLY)
    fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
    state=json.loads((home/'state.json').read_text())
    project=state['project']
    demo.ensure(re.fullmatch('v2live[0-9a-f]{12}',project),'Unexpected V2 project')
    demo.ensure(check('context','inspect','--format','{{.Endpoints.docker.Host}}').startswith('unix://'),'Local Docker required')
    legacy=check('ps','--no-trunc','-q','--filter','label=com.docker.compose.project=lowcode-nodecode','--filter','label=com.docker.compose.service=backend').splitlines()
    demo.ensure(len(legacy)<=1,'Multiple legacy backends, no switch performed')
    live('status')
    backup=home/('backup-'+str(time.time_ns()))
    backup.mkdir(mode=0o700)
    for db in ['demo','engine']:
        out=backup/(db+'.dump')
        with out.open('xb') as stream:
            subprocess.run(['docker','exec',project+'-pg','pg_dump','-U','postgres','-Fc',db],stdout=stream,env=demo.env,check=True)
        with out.open('rb') as stream:
            subprocess.run(['docker','exec','-i',project+'-pg','pg_restore','--list'],stdin=stream,stdout=subprocess.DEVNULL,check=True,env=demo.env)
    print('Private backup:',backup)
    live('fix')
    live('audit')
    if legacy:
        (backup/'legacy-id').write_text(legacy[0])
        check('stop',legacy[0])
        try:live('status')
        except BaseException:
            check('start',legacy[0])
            raise
        print('Rollback legacy backend: docker start '+legacy[0])
    print('Local V2 ready at http://localhost:'+str(state['web']))

if __name__=='__main__':
    try:promote()
    except subprocess.CalledProcessError:sys.exit('Local switch failed. Check Docker and the messages above.')

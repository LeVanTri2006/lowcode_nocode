"""Dedicated, loopback-only VPS profile. Never loads an existing local demo."""
import getpass, re, sys, subprocess
import demo, live

def policy(plan):
    cfg=live.policy(plan,server=True)
    if not plan:
        demo.ensure(cfg['derived'] and cfg['transfer'],'VPS requires both permissions. No deployment started.')
        key=getpass.getpass('Gemini API key (ẩn): ').strip()
        demo.ensure(re.fullmatch(r'[A-Za-z0-9._-]{20,512}',key),'Invalid key format')
        cfg['gemini']=key
    return dict(cfg,vps=True)

if __name__=='__main__':
    demo.ensure(len(sys.argv)==2 and sys.argv[1] in ('plan','start','status','stop','audit'),'Use plan | start | status | audit | stop')
    demo.home=demo.home.with_name('lowcode-v2-vps')
    demo.live_policy=policy
    try:demo.main()
    except subprocess.CalledProcessError as e:sys.exit(f'VPS V2 failed ({e.returncode}). State retained.')

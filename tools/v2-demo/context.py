from pathlib import Path
import shutil
from wire import wire

here=Path(__file__).resolve().parent
repo=here.parents[1]
def context(root,live=False):
    for src,dst,patterns in [('backend','app',['src','prisma','package*.json','tsconfig.json','scripts/build-ai-v2-workflows.cjs','scripts/ai-lab/fixture.cjs','scripts/ai-lab/live.cjs','scripts/ai-lab/pilot.cjs']),
                             ('frontend','ui',['src','public','index.html','package*.json','tsconfig*.json','vite.config.ts']),
                             ('workflows','workflows',['WF0[1245] V2 *.json','WF* V2 - Gemini *.json']),
                             ('tools/v2-demo','.', ['Dockerfile','*.cjs'])]:
        for pattern in patterns:
            for item in (repo/src).glob(pattern):
                dest=root/dst/item.relative_to(repo/src)
                dest.parent.mkdir(parents=True,exist_ok=True)
                if item.is_dir():shutil.copytree(item,dest,ignore=shutil.ignore_patterns('.env*','*.log','*.pem','*.key'))
                else:shutil.copy(item,dest)
    wire(root)
    if live:
        from wire import wire_live
        wire_live(root)
        shutil.rmtree(root/'app/scripts/ai-lab')
        for file in ['browser.cjs','test.cjs','fixture.cjs']:
            (root/file).unlink()
        (root/'prepare-live.cjs').replace(root/'prepare.cjs')

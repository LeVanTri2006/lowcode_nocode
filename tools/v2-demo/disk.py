"""Host disk review. Never prune Docker globally or remove containers or volumes."""
import json, shutil

def candidates(docker,project):
    def lines(*args):
        return docker(*args,read=True).splitlines()
    containers=lines('container','ls','-aq','--no-trunc')
    used=set(lines('container','inspect','--format','{{.Image}}',*containers)) if containers else set()
    for image in set(lines('image','ls','-q','--no-trunc','--filter','dangling=true'))-used:
        info=json.loads(docker('image','inspect',image,read=True))[0]
        if info.get('RepoTags') or info.get('RepoDigests'):continue
        cfg=info['Config']
        label=(cfg.get('Labels') or {}).get('local.lowcode.v2.project')
        if label and label!=project:continue
        if not label:
            # Older builds were unlabelled. Require the distinctive V2 Dockerfile.
            if cfg.get('WorkingDir')!='/app':continue
            history=docker('image','history','--no-trunc','--format','{{.CreatedBy}}',image,read=True)
            if not all(x in history for x in ('playwright@1.55.0','ln -s /app /backend','npm ci --ignore-scripts && npm run build')):continue
        yield image,info['Created'],('project '+label if label else 'V2 legacy, project unknown')

def review(docker,project):
    print('Free space on / before:',shutil.disk_usage('/').free//2**20,'MiB',flush=True)
    docker('system','df')
    found=list(candidates(docker,project))
    if not found:
        print('Không tìm thấy image V2 cũ phù hợp. Chưa xóa gì.')
        return
    for image,date,source in found:print(image,date,source)
    print('Chỉ xóa image trong danh sách trên, không có tag và không được container nào sử dụng.')
    if input('Nhập DON để xóa danh sách trên, Enter để hủy: ').strip()!='DON':return
    current={i for i,_,_ in candidates(docker,project)}
    for image,_,_ in found:
        if image in current:docker('image','rm',image)
    print('Free space on / after:',shutil.disk_usage('/').free//2**20,'MiB')
    docker('system','df')

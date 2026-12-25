"""Update the existing local owner through the authenticated n8n 2.44 API."""
import getpass, json, os, re, sys, tempfile
import demo as d

def store(name,value):
    with tempfile.NamedTemporaryFile(mode='w',dir=d.home,delete=False) as out:
        out.write(value)
        out.flush()
        os.fsync(out.fileno())
    os.replace(out.name,d.home/name)

def change():
    d.ensure(sys.stdin.isatty(),'Use an interactive terminal.')
    d.ensure(d.sql("SELECT count(*) FROM execution_entity WHERE status IN ('running','new','waiting')",'engine')=='0','Wait for active n8n executions.')
    email=input('Email đăng nhập n8n mới: ').strip().lower()
    d.ensure(re.fullmatch(r'[^@\s]+@[^@\s]+\.[^@\s]+',email),'Email không hợp lệ.')
    password=getpass.getpass('Mật khẩu n8n mới (ẩn): ')
    d.ensure(password==password.strip() and 8<=len(password.encode())<=72 and re.search('[A-Z]',password) and re.search('[0-9]',password),'Cần 8–72 byte, chữ hoa và số.')
    d.ensure(password==getpass.getpass('Nhập lại mật khẩu (ẩn): '),'Mật khẩu không khớp.')
    current=d.owner_email()
    old=(d.home/'owner.password').read_text().strip()
    # No credentials on the command line or in logs. Reuse the publisher's
    # isolated cookie session, without loading or publishing any workflows.
    client=(d.here/'publish.cjs').read_text().split('async function main(){')[0]
    def call(action,user,secret,identity=''):
        script=client+"""
(async()=>{
  const {action,user,secret,email,password,identity}=JSON.parse(require('node:fs').readFileSync(0,'utf8'));
  const me=await editor('login',{emailOrLdapLoginId:user,password:secret});
  assert(me.id&&me.email.toLowerCase()===user.toLowerCase()&&(!identity||identity===me.id));
  assert((me.role?.slug??me.role)==='global:owner');
  if(action==='email'){
    const result=await editor('change-email',{email,currentPassword:secret});
    if(result.status!=='changed')throw Error('Email confirmation required');
  }
  if(action==='password')await editor('me/password',{currentPassword:secret,newPassword:password},'PATCH');
  if(action==='profile'&&me.firstName==='Demo'&&me.lastName==='Local')
    await editor('me',{firstName:'Trí',lastName:'Lê Văn'},'PATCH');
  process.stdout.write(me.id);
})().catch(e=>{console.error(/^[a-z/-]+ HTTP [0-9]+$/.test(e.message)?e.message:e.message==='Email confirmation required'?e.message:'Owner verification failed');process.exitCode=1});
"""
        return d.compose('exec','-T','app','node','-e',script,read=True,
            data=json.dumps(dict(action=action,user=user,secret=secret,email=email,password=password,identity=identity))).strip()
    uid=call('email' if email!=current else 'verify',current,old)
    store('owner.email',email)
    if password!=old:
        call('password',email,old,uid)
        store('owner.password',password)
    call('profile',email,password,uid)
    print('Đã xác minh đăng nhập cùng tài khoản chủ n8n:',email)
    print(f'http://127.0.0.1:{d.editor}/')

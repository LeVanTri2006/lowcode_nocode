"""Local LIVE pilot. No provider call on startup."""
import getpass, json, os, re, sys, time, subprocess
import demo

def policy(plan,*,server=False):
    if plan:
        return dict(channel='',expires=0,retention=False,derived=False,transfer=False)
    demo.ensure(sys.stdin.isatty(),'Use an interactive terminal')
    channel=input('YouTube channel ID (UC…): ').strip()
    demo.ensure(re.fullmatch(r'UC[\w-]{22}',channel,re.ASCII),'Invalid channel ID')
    print('https://developers.google.com/youtube/terms/developer-policies')
    print('https://ai.google.dev/gemini-api/terms')
    days=7
    if server:
        duration=input('Số ngày vận hành và lưu trữ đã được phép trên VPS [7]: ').strip() or '7'
        demo.ensure(duration.isascii() and duration.isdigit() and 1<=int(duration)<=365,'Use 1–365 days')
        days=int(duration)
    print(f'Pilot {days} ngày. DB, execution và PDF phải được xóa đúng hạn. Không tự xóa volume.')
    demo.ensure(input('Đã xác nhận quyền thu thập, lưu trữ và kế hoạch xóa? Nhập LUU để tiếp tục: ')=='LUU','Storage locked')
    print('Chỉ nhập mã tham chiếu văn bản cho phép đúng phạm vi, không nhập khóa. Enter để khóa.')
    derived=input('YouTube phê duyệt chỉ số dẫn xuất và phân tích (III.E, III.L): ').strip()
    transfer=input('Quyền chuyển tiêu đề, mô tả, bằng chứng cho Gemini và điều khoản xử lý phù hợp: ').strip() if derived else ''
    for ref in (derived,transfer):
        demo.ensure(not ref or (8<=len(ref)<=250 and not ref.startswith('AIza')),'Invalid reference')
    def key(name):
        value=getpass.getpass(name+' API key: ').strip()
        demo.ensure(re.fullmatch(r'[A-Za-z0-9_-]{20,200}',value),'Invalid key format')
        return value
    return dict(channel=channel,expires=int(time.time()+days*86400)*1000,retention=True,
        derived=bool(derived),transfer=bool(transfer),references=[derived,transfer],
        youtube=key('YouTube'),gemini='')

def check_gemini():
    """Opt-in metadata request only. Never reads channel data or persists the key."""
    from urllib.request import build_opener, ProxyHandler, HTTPRedirectHandler, Request
    from urllib.error import HTTPError
    class NoRedirect(HTTPRedirectHandler):
        def redirect_request(self,*args,**kwargs):
            return None
    demo.ensure(sys.stdin.isatty(),'Use an interactive terminal')
    key=getpass.getpass('Gemini API key (ẩn, không lưu): ').strip()
    demo.ensure(re.fullmatch(r'[A-Za-z0-9._-]{20,512}',key),'Kiểm tra định dạng khóa.')
    model='models/gemini-3.5-flash-lite'
    client=build_opener(ProxyHandler({}),NoRedirect())
    request=Request('https://generativelanguage.googleapis.com/v1beta/'+model,headers={'x-goog-api-key':key})
    try:
        with client.open(request,timeout=15) as response:
            info=json.load(response)
    except HTTPError as error:
        reason={400:'Kiểm tra khóa và yêu cầu.',403:'Kiểm tra quyền API của project và giới hạn khóa.',404:'Model không có trên endpoint này hoặc project chưa được truy cập.',429:'Đã chạm giới hạn yêu cầu.'}
        sys.exit(f'HTTP {error.code} '+reason.get(error.code,'Không đọc được thông tin model.'))
    except (OSError,ValueError):
        sys.exit('Không đọc được phản hồi Google. Kiểm tra mạng, DNS và TLS.')
    demo.ensure('generateContent' in info.get('supportedGenerationMethods',[]),'Model chưa báo hỗ trợ generateContent.')
    print('Google trả thông tin model',model,'và hỗ trợ generateContent. Chưa chạy suy luận, chưa kiểm tra credential n8n.')

if __name__=='__main__':
    if sys.argv[1:]==['check-gemini']:
        check_gemini()
        sys.exit(0)
    demo.home=demo.home.with_name('lowcode-v2-live')
    demo.live_policy=policy
    try:demo.main()
    except subprocess.CalledProcessError as e:sys.exit(f'LIVE failed ({e.returncode}). State retained.')

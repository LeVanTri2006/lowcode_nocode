"""Configure private Gmail App Password for WF05 automatic alerts (stored outside Git)."""
import getpass, json, os, re, smtplib, sys, tempfile
import demo as d

def configure():
    d.ensure(sys.stdin.isatty(), 'Hãy chạy lệnh này trong Terminal tương tác.')
    path = d.home / 'keys' / 'gmail.json'
    current = json.loads(path.read_text()) if path.exists() else {}
    default_email = current.get('user') or ''
    default_to = current.get('to') or default_email
    print('=== Cấu hình Gmail tự động cho cảnh báo WF05 ===')
    print('Tạo Mật khẩu ứng dụng Google (16 ký tự) tại: https://myaccount.google.com/apppasswords')
    prompt_user = f'Email Gmail gửi đi [{default_email}]: ' if default_email else 'Email Gmail gửi đi: '
    user = (input(prompt_user).strip() or default_email).lower()
    d.ensure(re.fullmatch(r'[^@\s]+@[^@\s]+\.[^@\s]+', user), 'Email Gmail không hợp lệ.')
    raw_pw = getpass.getpass(f'Mật khẩu ứng dụng Gmail của {user} (16 ký tự, ẩn): ')
    app_pw = re.sub(r'\s+', '', raw_pw)
    d.ensure(16 <= len(app_pw) <= 64 and app_pw.isascii(), 'Mật khẩu ứng dụng cần ít nhất 16 ký tự ASCII (không dùng mật khẩu đăng nhập thường).')
    fallback_to = default_to or user
    to = (input(f'Email nhận cảnh báo mặc định [{fallback_to}]: ').strip() or fallback_to).lower()
    d.ensure(re.fullmatch(r'[^@\s]+@[^@\s]+\.[^@\s]+', to), 'Email nhận cảnh báo không hợp lệ.')
    print('Đang kiểm tra đăng nhập SMTP Gmail (smtp.gmail.com:465)...')
    try:
        with smtplib.SMTP_SSL('smtp.gmail.com', 465, timeout=15) as smtp:
            smtp.login(user, app_pw)
    except smtplib.SMTPAuthenticationError:
        sys.exit('Đăng nhập Gmail thất bại. Hãy chắc chắn đã bật Xác minh 2 bước và dùng đúng Mật khẩu ứng dụng 16 ký tự.')
    except OSError as exc:
        sys.exit(f'Không kết nối được smtp.gmail.com:465 ({exc}). Kiểm tra kết nối mạng.')
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(mode='w', dir=path.parent, delete=False) as out:
        json.dump({'user': user, 'appPassword': app_pw, 'to': to}, out)
        out.flush()
        os.fsync(out.fileno())
    os.chmod(out.name, 0o600)
    os.replace(out.name, path)
    print('Đã xác minh và lưu cấu hình Gmail riêng tư tại:', path)
    print('Không cần khởi động lại Docker — bạn có thể bấm "Gửi email thử ngay" trên trang WF05.')

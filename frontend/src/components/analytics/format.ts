export const fmt = (n: number | null | undefined, digits = 0) => n === null || n === undefined ? '—' : new Intl.NumberFormat('vi-VN', { maximumFractionDigits: digits }).format(n);
export const date = (value: string | Date | null | undefined) => value ? new Date(value).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' }) : 'Chưa có lần đo';
export const reasonText: Record<string, string> = {
  POLICY_NOT_CONFIRMED: 'Chưa xác nhận quyền sử dụng chỉ số tự tính',
  INSUFFICIENT_HISTORY: 'Chưa đủ dữ liệu · cần ít nhất hai lần đo',
  MISSING_COUNTER: 'Không có số đo hợp lệ cho chỉ số này',
  INVALID_OBSERVATION_TIME: 'Lần đo xảy ra trước ngày đăng hoặc thời gian không hợp lệ',
  INVALID_INTERVAL: 'Khoảng đo không hợp lệ hoặc timestamps trùng',
  ZERO_BASELINE: 'Mẫu số bằng 0 · không tính phần trăm',
  UNCONFIRMED_GROUP: 'Chưa đủ dữ liệu · nhóm video chưa được xác nhận',
  NO_OBSERVED_CHECKPOINT: 'Chưa đủ dữ liệu · thiếu lần đo tại mốc tuổi video',
  INSUFFICIENT_SAMPLE: 'Chưa đủ dữ liệu · cần ít nhất 5 video đối chiếu',
  NON_POSITIVE_PREVIOUS_SPEED: 'Chưa tính được tăng tốc từ khoảng đo trước',
};

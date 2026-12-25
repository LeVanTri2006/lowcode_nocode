export type N8nWorkflowCode = 'WF01' | 'WF03' | 'WF04' | 'WF05' | 'WF06' | 'WF07' | 'WF08' | 'WF09' | 'WF10';
export type N8nWebhookFailure = 'NOT_CONFIGURED' | 'AUTH_REJECTED' | 'HTTP_ERROR' | 'TIMEOUT' | 'CONNECTION_ERROR';

export class N8nWebhookError extends Error {
  readonly code: `${N8nWorkflowCode}_WEBHOOK_${N8nWebhookFailure}`;

  constructor(readonly workflowCode: N8nWorkflowCode, readonly failure: N8nWebhookFailure, readonly status: number, message: string) {
    super(message);
    this.name = 'N8nWebhookError';
    this.code = `${workflowCode}_WEBHOOK_${failure}`;
  }
}

export function validateN8nWebhookConfig(workflowCode: N8nWorkflowCode, configuredUrl?: string, configuredToken?: string) {
  let url: URL;
  try {
    url = new URL(configuredUrl?.trim() || '');
  } catch {
    throw new N8nWebhookError(workflowCode, 'NOT_CONFIGURED', 503, `Webhook ${workflowCode} chưa được cấu hình hợp lệ trên máy chủ.`);
  }
  const isPrivate172 = /^172\.(1[6-9]|2[0-9]|3[01])\.(25[0-5]|2[0-4][0-9]|1[0-9]{2}|[1-9]?[0-9])\.(25[0-5]|2[0-4][0-9]|1[0-9]{2}|[1-9]?[0-9])$/.test(url.hostname);
  const isLocalhost = ['localhost', '127.0.0.1', 'host.docker.internal'].includes(url.hostname) || isPrivate172;
  const isValidProtocol = url.protocol === 'https:' || (url.protocol === 'http:' && isLocalhost);
  if (!isValidProtocol || url.username || url.password || url.hash || !configuredToken?.trim()) {
    throw new N8nWebhookError(workflowCode, 'NOT_CONFIGURED', 503, `Webhook ${workflowCode} chưa được cấu hình hợp lệ trên máy chủ.`);
  }
  return { url, token: configuredToken.trim() };
}

export async function dispatchN8nWebhook(
  workflowCode: N8nWorkflowCode,
  configuredUrl: string | undefined,
  configuredToken: string | undefined,
  { timeoutMs = 10_000, fetchImpl = fetch, body, onSummary }: { timeoutMs?: number; fetchImpl?: typeof fetch; body?: unknown; onSummary?: (value:string)=>void } = {},
) {
  const { url, token } = validateN8nWebhookConfig(workflowCode, configuredUrl, configuredToken);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(url, {
      method: 'POST',
      headers: { 'x-workflow-token': token, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: controller.signal,
      redirect: 'manual',
      cache: 'no-store',
    });
    if (response.status === 401 || response.status === 403) {
      throw new N8nWebhookError(workflowCode, 'AUTH_REJECTED', 502, `n8n từ chối xác thực Webhook ${workflowCode}. Hãy kiểm tra cấu hình xác thực ở máy chủ.`);
    }
    if (!response.ok) {
      throw new N8nWebhookError(workflowCode, 'HTTP_ERROR', 502, `Webhook ${workflowCode} trả về lỗi HTTP ${response.status}.`);
    }
    if(onSummary){
      const result=await response.json();
      const row=Array.isArray(result)?result[0]:result;
      if(typeof row?.message!=='string'||!row.state)throw new N8nWebhookError(workflowCode,'HTTP_ERROR',502,'n8n chưa trả kết quả phân tích hợp lệ.');
      onSummary(row.message.slice(0,400));
    }
  } catch (error) {
    if (error instanceof N8nWebhookError) throw error;
    if (controller.signal.aborted) {
      throw new N8nWebhookError(workflowCode, 'TIMEOUT', 504, `Webhook ${workflowCode} phản hồi quá thời gian chờ. Chưa xác nhận yêu cầu đã được tiếp nhận.`);
    }
    throw new N8nWebhookError(workflowCode, 'CONNECTION_ERROR', 502, `Không thể kết nối tới Webhook ${workflowCode}. Chưa xác nhận yêu cầu đã được tiếp nhận.`);
  } finally {
    clearTimeout(timeout);
  }
}

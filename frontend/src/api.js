const API_URL = import.meta.env.VITE_API_URL || 'http://127.0.0.1:5000/api';

export async function apiRequest(path, { token, method = 'GET', body, signal, idempotencyKey, download = false } = {}) {
  let response;
  try {
    response = await fetch(`${API_URL}${path}`, {
      method,
      ...(signal ? { signal } : {}),
      headers: {
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  } catch (failure) {
    if (failure.name === 'AbortError') throw failure;
    throw new Error('Không kết nối được backend. Hãy kiểm tra server và thử lại.');
  }
  if (download && response.ok) {
    if (!response.headers.get('content-type')?.includes('text/csv')) throw new Error('Máy chủ chưa trả về tệp CSV hợp lệ.');
    return response.blob();
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data.message || 'Không thể xử lý yêu cầu.');
    error.status = response.status;
    error.code = data.code;
    throw error;
  }
  return data;
}

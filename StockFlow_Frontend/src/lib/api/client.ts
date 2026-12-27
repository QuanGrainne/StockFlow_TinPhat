import { tabSession } from '@/lib/auth/tabSession';
import { DEV_AUTO_LOGIN_ENABLED } from '@/lib/auth/flags';

const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:5000';

/** Độ dài tối đa từ khóa tìm kiếm (cùng mốc maxLength={255} của các ô tìm kiếm) */
export const MAX_SEARCH_LENGTH = 255;

/**
 * Cắt tham số tìm kiếm (?search=) còn MAX_SEARCH_LENGTH ký tự trước khi gửi.
 * Lý do: dán đoạn văn rất dài vào ô tìm kiếm → URL vượt ~8 KB → Kestrel trả 414 không kèm header CORS →
 * trình duyệt chỉ báo "Failed to fetch". Chỉ dựng lại URL khi thật sự phải cắt, các trường hợp khác giữ nguyên.
 */
function clampSearchParam(path: string): string {
  const q = path.indexOf('?');
  if (q < 0) return path;
  const params = new URLSearchParams(path.slice(q + 1));
  const search = params.get('search');
  if (search === null || search.length <= MAX_SEARCH_LENGTH) return path;
  params.set('search', search.slice(0, MAX_SEARCH_LENGTH));
  return `${path.slice(0, q)}?${params.toString()}`;
}

/** Xóa phiên hiện tại và đưa người dùng về màn đăng nhập. */
function redirectToLogin(): void {
  if (typeof window === 'undefined') return;
  tabSession.remove('stockflow_token');
  tabSession.remove('stockflow_user');
  tabSession.remove('stockflow_current_role');
  if (!window.location.pathname.includes('/login')) {
    // client.ts không phải component nên không dùng được useRouter; điều hướng cứng để xóa sạch state cũ.
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.assign('/login');
  }
}

/**
 * Lấy token xác thực hiện tại hoặc tự động lấy token admin nếu chưa đăng nhập.
 */
async function resolveAuthToken(providedToken?: string): Promise<string | undefined> {
  if (providedToken) return providedToken;
  if (typeof window === 'undefined') return undefined;

  let token = tabSession.get('stockflow_token');
  if (token) return token;

  // Nếu đang ở màn hình login thì không tự ý lấy token admin ngầm
  if (typeof window !== 'undefined' && window.location.pathname.includes('/login')) {
    return undefined;
  }

  // Chỉ tự đăng nhập admin khi chạy dev và người dùng CHƯA từng đăng nhập trên trình duyệt này.
  // Nếu đã có phiên của một nhân viên (stockflow_user), tuyệt đối không âm thầm nâng lên admin.
  if (!DEV_AUTO_LOGIN_ENABLED || tabSession.get('stockflow_user')) {
    return undefined;
  }

  // Nếu chưa có token trong localStorage (chưa qua màn login), tự động lấy token admin để dev / test thông suốt
  try {
    const res = await fetch(`${API_BASE_URL}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'TinPhat@2026' }),
    });
    if (res.ok) {
      const data = await res.json();
      if (data.token) {
        tabSession.set('stockflow_token', data.token);
        tabSession.set('stockflow_user', JSON.stringify(data));
        return data.token;
      }
    }
  } catch {
    // Backend chưa chạy hoặc lỗi mạng, bỏ qua
  }

  return undefined;
}

async function buildHeaders(token?: string): Promise<HeadersInit> {
  const authToken = await resolveAuthToken(token);
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (authToken) {
    headers['Authorization'] = `Bearer ${authToken}`;
  }
  return headers;
}

export interface ApiClientError extends Error {
  status?: number;
  response?: any;
  /**
   * Mã lỗi máy đọc do backend gắn ở đầu thông báo (VD "PHONE_EXISTS"), đã được tách khỏi `message`.
   * Màn hình nào cần tô đỏ đúng ô thì so theo mã này, không so chuỗi.
   */
  code?: string;
  /**
   * Dữ liệu máy đọc backend đính kèm, đã tách khỏi `message`. Giữ nguyên dạng chuỗi vì có thể là
   * số lớn hơn khả năng biểu diễn chính xác của `number` — chuyển tiếp nguyên văn, đừng tính toán.
   */
  meta?: Record<string, string>;
}

/**
 * Lỗi nghiệp vụ backend trả về có chủ đích (400/409): trùng số điện thoại, sai định dạng, vượt
 * hạn mức... Màn hình đã hiện câu này cho người dùng rồi nên KHÔNG nên `console.error` thêm —
 * Next.js dev dựng mỗi console.error thành một "Console Error" trên overlay, làm lỗi nghiệp vụ
 * bình thường trông như lỗi hệ thống. Chỉ log những lỗi ngoài dự kiến (500, mất mạng).
 */
export const isBusinessError = (e: unknown): boolean => {
  const status = (e as ApiClientError)?.status;
  return status === 400 || status === 409;
};

// Service và màn hình có thể cùng bắt một lỗi. Chỉ ghi một lần cho mỗi đối tượng lỗi.
const loggedApiErrors = new WeakSet<object>();

export function logApiError(context: string, error: unknown): void {
  if (isBusinessError(error)) return;
  if (error !== null && typeof error === 'object') {
    if (loggedApiErrors.has(error)) return;
    loggedApiErrors.add(error);
  }
  console.error(context, error);
}

/**
 * Backend gắn mã lỗi ở đầu câu theo kiểu "PHONE_EXISTS:Số điện thoại ... đã tồn tại."
 * Tách mã ra khỏi câu hiển thị ngay tại đây, để 49 chỗ đang hiện thẳng `err.message` không
 * phơi mã kỹ thuật cho người dùng. Bắt buộc có dấu gạch dưới nên không cắt nhầm những câu mở
 * đầu bằng mã chứng từ như "LSX00002: ..." hay "NCC-01: ...".
 */
function splitErrorCode(message: string): { code?: string; text: string } {
  const m = /^([A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+):\s*/.exec(message);
  return m ? { code: m[1], text: message.slice(m[0].length) } : { text: message };
}

/**
 * Backend đính dữ liệu máy đọc ở cuối câu theo dạng " [[khóa=giá trị]]" (xem CreditLimitMeta).
 * Tách ra khỏi câu hiển thị và giữ NGUYÊN DẠNG CHUỖI — các con số này có thể vượt khả năng biểu
 * diễn chính xác của kiểu number trong JS, nên tuyệt đối không ép sang number rồi tính toán.
 */
function splitErrorMeta(message: string): { meta?: Record<string, string>; text: string } {
  const m = /\s*\[\[([^\]]+)\]\]\s*$/.exec(message);
  if (!m) return { text: message };
  const meta: Record<string, string> = {};
  for (const pair of m[1].split(';')) {
    const i = pair.indexOf('=');
    if (i > 0) meta[pair.slice(0, i).trim()] = pair.slice(i + 1).trim();
  }
  return { meta, text: message.slice(0, m.index) };
}

/**
 * Base API client with JWT auth header injection, error handling, and auto-token recovery.
 */
export const apiClient = {
  async get<T>(path: string, token?: string): Promise<T> {
    const headers = await buildHeaders(token);
    const res = await fetch(`${API_BASE_URL}${clampSearchParam(path)}`, { headers });
    return handleResponse<T>(res, () => apiClient.get<T>(path, token));
  },

  async post<T>(path: string, body: unknown, token?: string): Promise<T> {
    const headers = await buildHeaders(token);
    const res = await fetch(`${API_BASE_URL}${path}`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    });
    return handleResponse<T>(res, () => apiClient.post<T>(path, body, token));
  },

  async put<T>(path: string, body: unknown, token?: string): Promise<T> {
    const headers = await buildHeaders(token);
    const res = await fetch(`${API_BASE_URL}${path}`, {
      method: 'PUT',
      headers,
      body: JSON.stringify(body),
    });
    return handleResponse<T>(res, () => apiClient.put<T>(path, body, token));
  },

  async delete<T>(path: string, token?: string): Promise<T> {
    const headers = await buildHeaders(token);
    const res = await fetch(`${API_BASE_URL}${path}`, {
      method: 'DELETE',
      headers,
    });
    return handleResponse<T>(res, () => apiClient.delete<T>(path, token));
  },

  async patch<T>(path: string, body?: unknown, token?: string): Promise<T> {
    const headers = await buildHeaders(token);
    const res = await fetch(`${API_BASE_URL}${path}`, {
      method: 'PATCH',
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    return handleResponse<T>(res, () => apiClient.patch<T>(path, body, token));
  },
};

async function handleResponse<T>(res: Response, retryFn?: () => Promise<T>): Promise<T> {
  if (!res.ok) {
    // Xử lý riêng mã lỗi 401 Unauthorized (hết hạn token hoặc token không hợp lệ)
    if (res.status === 401 && typeof window !== 'undefined') {
      const hadSession = !!tabSession.get('stockflow_user');
      tabSession.remove('stockflow_token');

      // Chưa từng đăng nhập + đang dev: thử tự đăng nhập admin và retry 1 lần
      if (!hadSession && retryFn) {
        const refreshedToken = await resolveAuthToken();
        if (refreshedToken) {
          return retryFn();
        }
      }

      // Phiên của nhân viên đã hết hạn / tài khoản bị khóa: buộc đăng nhập lại đúng tài khoản
      redirectToLogin();
      const authErr = new Error('Phiên đăng nhập đã hết hạn hoặc chưa đăng nhập. Vui lòng đăng nhập lại.') as ApiClientError;
      authErr.status = 401;
      throw authErr;
    }

    const error = await res.json().catch(() => ({ message: res.statusText }));
    // Lỗi kiểm tra dữ liệu (FluentValidation / ProblemDetails): { message: "Dữ liệu không hợp lệ.", errors: { field: [..] } }
    // → hiện đúng lý do của từng ô thay vì câu chung chung
    const fieldErrors: string[] =
      error?.errors && typeof error.errors === 'object'
        ? Object.values(error.errors as Record<string, unknown>)
            .flatMap((v) => (Array.isArray(v) ? v : [v]))
            .filter((v): v is string => typeof v === 'string' && v.trim() !== '')
        : [];
    const msg =
      fieldErrors.length > 0
        ? Array.from(new Set(fieldErrors)).join(' ')
        : error?.message || error?.title || `HTTP error ${res.status}`;
    const { code, text } = splitErrorCode(msg);
    const { meta, text: clean } = splitErrorMeta(text);
    const customErr = new Error(clean) as ApiClientError;
    customErr.status = res.status;
    customErr.response = error;
    customErr.code = code;
    customErr.meta = meta;
    throw customErr;
  }
  if (res.status === 204 || res.headers.get('content-length') === '0') return undefined as unknown as T;
  return res.json() as Promise<T>;
}

import createClient from 'openapi-fetch';
import { ElMessage } from 'element-plus';
import type { paths, components } from './schema';

export type Models = components['schemas'];
export const api = createClient<paths>({ credentials: 'same-origin' });
let csrf = '';
let onExpired: (() => void) | undefined;
let onForbidden: (() => void) | undefined;
export const setCsrf = (token: string) => { csrf = token; };
export const setAccessHandlers = (expired: () => void, forbidden: () => void) => { onExpired = expired; onForbidden = forbidden; };
api.use({
    onRequest({ request }) {
        if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method)) {
            request.headers.set('X-Admin-Request', '1');
            if (csrf) request.headers.set('X-CSRF-Token', csrf);
        }
        return request;
    },
    onResponse({ response, schemaPath }) {
        if (!schemaPath.startsWith('/api/v1/auth/')) {
            if (response.status === 401) onExpired?.();
            if (response.status === 403) onForbidden?.();
        }
        return response;
    },
});

export class ApiError extends Error {
    constructor(public readonly status: number, public readonly code: string, message: string, public readonly requestId?: string) { super(message); }
}
export async function result<T>(request: Promise<{ response: Response; data?: T; error?: unknown }>): Promise<T> {
    let value;
    try { value = await request; }
    catch { throw new ApiError(0, 'NETWORK_ERROR', '无法连接到服务，请检查网络后重试'); }
    if (value.response.ok) return value.data as T;
    const error = value.error as Partial<Models['ErrorDto']> | undefined;
    throw new ApiError(value.response.status, error?.code ?? 'HTTP_ERROR', error?.message ?? '请求未能完成，请稍后重试', error?.requestId ?? value.response.headers.get('X-Request-Id') ?? undefined);
}
export function feedback(error: unknown) {
    const text = error instanceof ApiError ? [error.message, error.requestId && `请求 ID：${error.requestId}`].filter(Boolean).join(' · ') : '操作未能完成，请稍后重试';
    ElMessage.error({ message: text, duration: 6000 });
}
export async function uploadFile(path: string, file: File): Promise<Models['FileItem']> {
    const body = new FormData();
    body.append('file', file);
    let response: Response;
    try {
        response = await fetch(path, { method: 'POST', body, credentials: 'same-origin', headers: { 'X-Admin-Request': '1', ...(csrf && { 'X-CSRF-Token': csrf }) } });
    } catch { throw new ApiError(0, 'NETWORK_ERROR', '无法连接到服务，请检查网络后重试'); }
    if (response.status === 401) onExpired?.();
    if (response.status === 403) onForbidden?.();
    const payload = await response.json().catch(() => undefined) as Models['FileItem'] | Partial<Models['ErrorDto']> | undefined;
    if (response.ok) return payload as Models['FileItem'];
    const error = payload as Partial<Models['ErrorDto']> | undefined;
    throw new ApiError(response.status, error?.code ?? 'HTTP_ERROR', error?.message ?? '上传未能完成，请稍后重试', error?.requestId ?? response.headers.get('X-Request-Id') ?? undefined);
}
export const dateTime = (value: string) => new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'medium' }).format(new Date(value));
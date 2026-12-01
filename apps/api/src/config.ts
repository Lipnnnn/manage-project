import { join, resolve } from 'node:path';

export const production = () => process.env.NODE_ENV === 'production';

export function appOrigin() {
    const value = process.env.APP_ORIGIN ?? (production() ? '' : 'http://localhost:5173');
    const url = new URL(value);
    if (url.origin !== value || !['http:', 'https:'].includes(url.protocol) || (production() && url.protocol !== 'https:')) {
        throw new Error('APP_ORIGIN 必须是完整来源（不含末尾斜杠），生产环境必须使用 HTTPS');
    }
    return value;
}

export function cookieOptions() {
    return { httpOnly: true, secure: production(), sameSite: 'lax' as const, path: '/' };
}

export const cookieName = () => production() ? '__Host-admin_session' : 'admin_session';
export const sessionAge = 8 * 60 * 60 * 1000;

export const uploadDir = () => resolve(process.env.UPLOAD_DIR ?? join(process.cwd(), '.local', 'uploads'));
export const maxUploadBytes = 20 * 1024 * 1024;

// 公开接口由外部站点消费（域名与 API 不同），返回的资源地址必须是绝对地址：
// 优先使用 PUBLIC_ORIGIN 配置，未配置时按本次请求的来源推导（生产环境已信任反向代理转发头）
export function publicBaseUrl(req: { protocol: string; get(name: string): string | undefined }) {
    const configured = process.env.PUBLIC_ORIGIN?.trim().replace(/\/+$/, '');
    return configured || `${req.protocol}://${req.get('host') ?? ''}`;
}
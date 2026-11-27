import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia } from 'pinia';
import { createMemoryHistory } from 'vue-router';
import { createSSRApp, h } from 'vue';
import { renderToString } from 'vue/server-renderer';
import Users from '../src/views/Users.vue';
import { api, type Models } from '../src/api/client';
import { localDestination, makeRouter } from '../src/router';
import { useSession } from '../src/session';

vi.mock('element-plus', () => ({ ElMessage: { error: vi.fn() }, ElMessageBox: { confirm: vi.fn() } }));
const get = vi.spyOn(api, 'GET');
const post = vi.spyOn(api, 'POST');
const ok = <T,>(data: T) => ({ response: new Response(null, { status: 200 }), data });
const denied = { response: new Response(null, { status: 401 }), error: { code: 'UNAUTHENTICATED', message: '未登录' } };
const reader: Models['CurrentUser'] = { id: 'u1', username: 'reader', displayName: '读者', system: false, permissions: ['user:read'], csrfToken: 'token', navigation: [{ pageKey: 'users', label: '用户管理', path: '/users' }] };

beforeEach(() => { get.mockReset(); post.mockReset(); });
describe('会话与前端路由', () => {
    it('匿名访问受保护页面时转到登录并保留目的页', async () => {
        get.mockResolvedValue(denied);
        const router = makeRouter(createMemoryHistory(), createPinia());
        await router.push('/users');
        expect(router.currentRoute.value.name).toBe('login');
        expect(router.currentRoute.value.query.next).toBe('/users');
    });

    it('登录后仅开放已授权模块和操作，撤权后路由拦截', async () => {
        const pinia = createPinia(), router = makeRouter(createMemoryHistory(), pinia), session = useSession(pinia);
        get.mockResolvedValue(denied);
        await router.push('/login');
        post.mockResolvedValue(ok({ csrfToken: 'token' }));
        get.mockResolvedValue(ok(reader));
        await session.login({ username: 'reader', password: 'placeholder-not-a-secret' });
        await router.push('/users');
        expect(router.currentRoute.value.name).toBe('users');
        expect(session.navigation.map(i => i.pageKey)).toEqual(['users']);
        expect(session.can('user:create')).toBe(false);
        await router.push('/roles');
        expect(router.currentRoute.value.name).toBe('forbidden');
        get.mockResolvedValue(ok({ ...reader, navigation: [], permissions: [] }));
        await router.push('/users');
        expect(router.currentRoute.value.name).toBe('forbidden');
        expect(session.can('user:read')).toBe(false);
    });

    it('退出清空权限快照，服务不可达时显示重试入口', async () => {
        const pinia = createPinia(), router = makeRouter(createMemoryHistory(), pinia), session = useSession(pinia);
        get.mockResolvedValue(ok(reader));
        await router.push('/');
        post.mockResolvedValue({ response: new Response(null, { status: 204 }) });
        await session.logout();
        expect(session.user).toBeNull();
        await router.push('/users');
        expect(router.currentRoute.value.name).toBe('login');
        get.mockRejectedValue(new Error('offline'));
        const offline = makeRouter(createMemoryHistory(), createPinia());
        await offline.push('/');
        expect(offline.currentRoute.value.name).toBe('unavailable');
    });

    it('用户页面按操作权限渲染新增按钮', async () => {
        async function render(permissions: string[]) {
            const pinia = createPinia();
            const app = createSSRApp(Users).use(pinia);
            useSession(pinia).user = { ...reader, permissions };
            app.directive('loading', {});
            for (const name of ['ElTable', 'ElTableColumn', 'ElDialog', 'ElInput', 'ElPagination', 'ElTag', 'ElForm', 'ElFormItem', 'ElSwitch', 'ElSelect', 'ElOption']) {
                app.component(name, { render: () => h('div') });
            }
            app.component('ElButton', { render() { return h('button', this.$slots.default?.()); } });
            return renderToString(app);
        }
        expect(await render(['user:read'])).not.toContain('＋ 新增用户');
        expect(await render(['user:read', 'user:create'])).toContain('＋ 新增用户');
    });

    it('不接受站外的登录回跳', () => {
        for (const path of ['//other.test', 'https://other.test', '/\\other.test', '/login']) expect(localDestination(path)).toBe('/');
        expect(localDestination('/users')).toBe('/users');
    });
});
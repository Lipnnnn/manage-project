import { createRouter, type RouterHistory } from 'vue-router';
import type { Pinia } from 'pinia';
import { setAccessHandlers } from './api/client';
import { useSession } from './session';

export function makeRouter(history: RouterHistory, pinia: Pinia) {
    const router = createRouter({
        history, routes: [
            { path: '/login', name: 'login', component: () => import('./views/Login.vue'), meta: { title: '登录', public: true } },
            { path: '/unavailable', name: 'unavailable', component: () => import('./views/Status.vue'), meta: { title: '连接失败', public: true, status: 'unavailable' } },
            {
                path: '/', component: () => import('./views/Layout.vue'), children: [
                    { path: '', name: 'dashboard', component: () => import('./views/Dashboard.vue'), meta: { title: '工作台' } },
                    { path: 'users', name: 'users', component: () => import('./views/Users.vue'), meta: { title: '用户管理', permission: 'user:read' } },
                    { path: 'posts', name: 'posts', component: () => import('./views/Posts.vue'), meta: { title: '博客管理', permission: 'post:read' } },
                    { path: 'files', name: 'files', component: () => import('./views/Files.vue'), meta: { title: '文件管理', permission: 'file:read' } },
                    { path: 'roles', name: 'roles', component: () => import('./views/Roles.vue'), meta: { title: '角色与权限', permission: 'role:read' } },
                    { path: 'menus', name: 'menus', component: () => import('./views/Menus.vue'), meta: { title: '菜单管理', permission: 'menu:read' } },
                    { path: 'audit', name: 'audit', component: () => import('./views/Audit.vue'), meta: { title: '操作日志', permission: 'audit:read' } },
                    { path: 'forbidden', name: 'forbidden', component: () => import('./views/Status.vue'), meta: { title: '没有访问权限', status: 'forbidden' } },
                    { path: ':pathMatch(.*)*', name: 'not-found', component: () => import('./views/Status.vue'), meta: { title: '页面不存在', status: 'not-found' } },
                ]
            },
        ]
    });
    const auth = useSession(pinia);
    router.beforeEach(async to => {
        if (to.name === 'unavailable') return;
        if (!auth.ready || (!to.meta.public && auth.user)) {
            try { await auth.refresh(); } catch { return { name: 'unavailable' }; }
        }
        if (to.name === 'login') return auth.user ? { name: 'dashboard' } : undefined;
        if (!auth.user) return { name: 'login', query: { next: to.path } };
        if (typeof to.meta.permission === 'string' && !auth.can(to.meta.permission)) return { name: 'forbidden' };
    });
    router.afterEach(to => { if (typeof document !== 'undefined') document.title = `${to.meta.title ?? '管理工作台'} · 管理控制台`; });
    setAccessHandlers(() => {
        auth.clear();
        if (router.currentRoute.value.name !== 'login') void router.replace({ name: 'login', query: { next: router.currentRoute.value.path } });
    }, () => {
        void auth.refresh().then(() => {
            const permission = router.currentRoute.value.meta.permission;
            if (!auth.user) void router.replace({ name: 'login' });
            else if (typeof permission === 'string' && !auth.can(permission)) void router.replace({ name: 'forbidden' });
        }).catch(() => undefined);
    });
    return router;
}

export function localDestination(value: unknown) {
    return typeof value === 'string' && /^\/(?![\\/])/.test(value) && !value.includes('\\') && !/^\/login(?:[?#]|$)/.test(value) ? value : '/';
}
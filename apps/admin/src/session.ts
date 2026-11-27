import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import { api, ApiError, type Models, result, setCsrf } from './api/client';

export const useSession = defineStore('session', () => {
    const user = ref<Models['CurrentUser'] | null>(null);
    const ready = ref(false);
    const navigation = computed(() => user.value?.navigation ?? []);
    let pending: Promise<void> | undefined;
    let revision = 0;
    function clear() {
        revision++;
        user.value = null;
        setCsrf('');
        ready.value = true;
    }
    function refresh() {
        if (pending) return pending;
        const start = revision;
        const load = async () => {
            try {
                const current = await result(api.GET('/api/v1/auth/me'));
                if (start === revision) { user.value = current; setCsrf(current.csrfToken); ready.value = true; }
            } catch (error) {
                if (error instanceof ApiError && error.status === 401) { if (start === revision) clear(); }
                else throw error;
            }
        };
        pending = load().finally(() => { pending = undefined; });
        return pending;
    }
    async function login(body: Models['LoginInput']) {
        if (pending) await pending.catch(() => undefined);
        const { csrfToken } = await result(api.POST('/api/v1/auth/login', { body }));
        setCsrf(csrfToken);
        await refresh();
        if (!user.value) throw new ApiError(401, 'UNAUTHENTICATED', '登录会话未建立，请重试');
    }
    async function logout() {
        try { await result(api.POST('/api/v1/auth/logout')); }
        catch (error) { if (!(error instanceof ApiError && error.status === 401)) throw error; }
        clear();
    }
    const can = (permission: string) => user.value?.permissions.includes(permission) ?? false;
    return { user, ready, navigation, can, refresh, clear, login, logout };
});
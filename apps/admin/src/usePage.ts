import { onMounted, ref, shallowRef } from 'vue';
import { feedback } from './api/client';

export function usePage<T>(load: (query: { page: number; pageSize: number }) => Promise<{ items: T[]; total: number }>) {
    const rows = shallowRef<T[]>([]);
    const page = ref(1), total = ref(0), busy = ref(false), failed = ref(false);
    const pageSize = 20;
    let version = 0;
    async function reload(number = page.value) {
        const started = ++version;
        page.value = number;
        busy.value = true;
        failed.value = false;
        try {
            const value = await load({ page: number, pageSize });
            if (started !== version) return;
            const lastPage = Math.max(1, Math.ceil(value.total / pageSize));
            if (number > lastPage) return await reload(lastPage);
            rows.value = value.items;
            total.value = value.total;
        } catch (error) {
            if (started === version) { failed.value = true; rows.value = []; total.value = 0; feedback(error); }
        } finally { if (started === version) busy.value = false; }
    }
    onMounted(() => void reload());
    return { rows, page, pageSize, total, busy, failed, reload };
}
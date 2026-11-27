<script setup lang="ts">
import { computed } from 'vue';
import { RouterLink, useRoute } from 'vue-router';
import Mark from '../components/Mark.vue';
const route = useRoute();
const status = computed(() => route.meta.status === 'forbidden'
  ? { code: '403', title: '没有访问权限', desc: '当前账号无法访问这个模块，请联系系统管理员。' }
  : route.meta.status === 'unavailable' ? { code: '连接失败', title: '暂时无法连接服务', desc: '请检查网络或确认 API 已启动，再返回重试。' }
    : { code: '404', title: '页面不存在', desc: '链接可能已失效，也可以从工作台重新进入。' });
</script>

<template>
  <section class="panel status-panel" :class="{ 'status-standalone': route.meta.public }"><span class="module-icon"><Mark name="roles" /></span><div class="eyebrow">{{ status.code }}</div><h1>{{ status.title }}</h1><p class="muted">{{ status.desc }}</p><RouterLink class="text-link" to="/">返回工作台 <Mark name="arrow" :size="16" /></RouterLink></section>
</template>
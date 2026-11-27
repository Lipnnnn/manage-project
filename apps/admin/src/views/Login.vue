<script setup lang="ts">
import { ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ApiError } from '../api/client';
import Mark from '../components/Mark.vue';
import { localDestination } from '../router';
import { useSession } from '../session';
const session = useSession(), route = useRoute(), router = useRouter();
const username = ref(''), password = ref(''), busy = ref(false), errorText = ref('');
async function submit() {
  if (busy.value) return;
  const account = username.value.trim();
  if (!/^[a-z0-9][a-z0-9_.-]{2,31}$/.test(account) || !password.value) { errorText.value = '请输入有效的账号和密码'; return; }
  busy.value = true;
  errorText.value = '';
  try {
    await session.login({ username: account, password: password.value });
    password.value = '';
    await router.replace(localDestination(route.query.next));
  } catch (error) {
    errorText.value = error instanceof ApiError ? [error.message, error.requestId && `请求 ID：${error.requestId}`].filter(Boolean).join(' · ') : '登录失败，请稍后重试';
  } finally { busy.value = false; }
}
</script>

<template>
  <div class="login-screen">
    <section class="login-story">
      <div class="brand"><span class="brand-icon"><Mark name="brand" :size="24" /></span><span>管理控制台<small>ADMIN CONSOLE</small></span></div>
      <div class="story-copy"><div class="eyebrow light">管理工作台</div><h1>系统配置<br>集中管理</h1><p>在同一处管理用户、角色权限、系统菜单与操作记录。</p></div>
      <div class="story-foot"><span class="signal-dot" /> 统一认证与权限管理</div>
    </section>
    <main class="login-body">
      <form class="login-form" @submit.prevent="submit">
        <div class="eyebrow">管理员入口</div><h2>登录管理后台</h2><p class="muted">使用已开通权限的账号继续。</p>
        <label for="login-account">账号</label><input id="login-account" v-model="username" autocomplete="username" maxlength="32" placeholder="请输入账号" required>
        <label for="login-password">密码</label><input id="login-password" v-model="password" type="password" autocomplete="current-password" maxlength="128" placeholder="请输入密码" required>
        <p v-if="errorText" class="login-error" role="alert">{{ errorText }}</p>
        <button class="login-submit" :disabled="busy" type="submit">{{ busy ? '正在登录…' : '登 录' }} <Mark name="arrow" :size="18" /></button>
        <p class="login-help">如需开通或重置账号，请联系系统管理员。</p>
      </form>
    </main>
  </div>
</template>
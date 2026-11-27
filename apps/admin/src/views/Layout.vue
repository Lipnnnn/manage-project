<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { RouterLink, RouterView, useRoute, useRouter } from 'vue-router';
import { feedback } from '../api/client';
import Mark from '../components/Mark.vue';
import { useSession } from '../session';
const session = useSession(), router = useRouter(), route = useRoute();
const drawer = ref(false), signingOut = ref(false);
const title = computed(() => session.navigation.find(item => item.path === route.path)?.label ?? route.meta.title);
const avatar = computed(() => Array.from(session.user?.displayName ?? '?')[0]);
watch(() => route.fullPath, () => { drawer.value = false; });
async function signOut() {
  if (signingOut.value) return;
  signingOut.value = true;
  try { await session.logout(); await router.replace({ name: 'login' }); }
  catch (error) { feedback(error); }
  finally { signingOut.value = false; }
}
</script>

<template>
  <div class="shell">
    <button v-if="drawer" type="button" class="nav-scrim" aria-label="关闭导航" @click="drawer = false" />
    <aside class="sidebar" :class="{ 'is-open': drawer }" id="sidebar">
      <RouterLink class="brand" to="/"><span class="brand-icon"><Mark name="brand" :size="23" /></span><span>管理控制台<small>ADMIN CONSOLE</small></span></RouterLink>
      <nav aria-label="主导航"><p class="nav-title">系统导航</p>
        <RouterLink v-for="item in session.navigation" :key="item.pageKey" :to="item.path" class="nav-link" exact-active-class="is-active"><Mark :name="item.pageKey" :size="18" />{{ item.label }}</RouterLink>
        <p v-if="!session.navigation.length" class="nav-empty">暂无可用菜单</p>
      </nav>
      <div class="sidebar-foot"><span class="signal-dot" /> 通用管理后台</div>
    </aside>
    <div class="workspace">
      <header class="topbar">
        <div class="breadcrumb"><button class="nav-toggle" type="button" aria-controls="sidebar" :aria-expanded="drawer" aria-label="切换导航" @click="drawer = !drawer"><Mark name="menu" /></button><RouterLink to="/">控制台</RouterLink><span>/</span><strong>{{ title }}</strong></div>
        <div class="profile"><span class="avatar">{{ avatar }}</span><div class="profile-copy"><strong>{{ session.user?.displayName }}</strong><small>{{ session.user?.system ? '系统管理员' : '后台用户' }}</small></div><button type="button" class="logout" :disabled="signingOut" title="退出登录" aria-label="退出登录" @click="signOut"><Mark name="logout" :size="18" /></button></div>
      </header>
      <main class="content"><RouterView /></main>
    </div>
  </div>
</template>
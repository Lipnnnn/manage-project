<script setup lang="ts">
import { computed } from 'vue';
import { RouterLink } from 'vue-router';
import Mark from '../components/Mark.vue';
import { useSession } from '../session';
const auth = useSession();
const modules = computed(() => auth.navigation.filter(item => item.pageKey !== 'dashboard'));
const descriptions: Record<string, string> = {
  users: '查看账号、维护用户状态与角色分配。',
  posts: '撰写技术笔记、教程与随笔，公开发布供个人网站展示。',
  files: '上传附件，按图片、文档等类型管理并控制公开范围；每人只见自己上传的文件。',
  roles: '查看角色和权限，并配置系统访问范围。',
  menus: '维护导航名称、排序及可见性。',
  audit: '按操作者、动作或结果查询操作记录。',
};
</script>

<template>
  <div class="page-stack">
    <section class="welcome">
      <div class="welcome-copy">
        <div class="eyebrow light">管理工作台</div>
        <h1>欢迎回来，{{ auth.user?.displayName }}</h1>
        <p>从下方入口进入你有权访问的管理模块。</p>
      </div>
      <div class="welcome-art" aria-hidden="true"><Mark name="brand" :size="120" /></div>
    </section>
    <section aria-labelledby="modules">
      <div class="section-heading">
        <div>
          <h2 id="modules">常用模块</h2>
          <p>根据当前账号权限显示</p>
        </div><span class="pill">{{ modules.length }} 个入口</span>
      </div>
      <div v-if="modules.length" class="module-grid">
        <RouterLink v-for="item in modules" :key="item.pageKey" class="module-card" :to="item.path">
          <span class="module-icon"><Mark :name="item.pageKey" :size="22" /></span><span class="module-arrow"><Mark
              name="arrow" :size="17" /></span><strong>{{ item.label }}</strong><span class="muted">{{
                descriptions[item.pageKey] ?? '进入管理模块。' }}</span>
        </RouterLink>
      </div>
      <div v-else class="panel empty">暂无可访问的管理模块。如需更多权限，请联系系统管理员。</div>
    </section>
  </div>
</template>
<script setup lang="ts">
import { reactive, ref } from 'vue';
import { ElMessage } from 'element-plus';
import { api, feedback, type Models, result } from '../api/client';
import ListFoot from '../components/ListFoot.vue';
import { useSession } from '../session';
import { usePage } from '../usePage';
const auth = useSession();
const { rows, page, pageSize, total, busy, failed, reload } = usePage(query => result(api.GET('/api/v1/menus', { params: { query } })));
const current = ref<Models['MenuItem']>(), show = ref(false), saving = ref(false);
const form = reactive({ label: '', sort: 0 as number | undefined, visible: true });
function open(row: Models['MenuItem']) {
  current.value = row; Object.assign(form, { label: row.label, sort: row.sort, visible: row.visible }); show.value = true;
}
async function save() {
  if (saving.value || !current.value) return;
  const label = form.label.trim(), sort = form.sort;
  if (!label || sort === undefined || !Number.isInteger(sort) || sort < 0 || sort > 9999) { ElMessage.warning('请填写名称和有效的排序值'); return; }
  saving.value = true;
  try {
    await result(api.PATCH('/api/v1/menus/{pageKey}', { params: { path: { pageKey: current.value.pageKey } }, body: { label, sort, visible: form.visible } }));
    show.value = false; ElMessage.success('菜单配置已保存'); void reload(); void auth.refresh().catch(feedback);
  } catch (error) { feedback(error); }
  finally { saving.value = false; }
}
</script>

<template>
  <div class="page-stack">
    <header class="page-heading"><div><div class="eyebrow">系统管理</div><h1>菜单管理</h1><p>配置已注册页面的导航名称、顺序与可见性；隐藏菜单不改变页面或接口权限。</p></div></header>
    <section class="panel table-panel" aria-label="菜单列表">
      <el-table v-loading="busy" :data="rows" row-key="pageKey" :empty-text="failed ? '加载失败' : '暂无菜单'">
        <el-table-column prop="label" label="菜单名称" min-width="170" show-overflow-tooltip />
        <el-table-column prop="pageKey" label="页面标识" min-width="120" />
        <el-table-column label="路由" min-width="140"><template #default="{ row }"><code>{{ row.path }}</code></template></el-table-column>
        <el-table-column prop="sort" label="排序" width="90" />
        <el-table-column label="可见性" width="110"><template #default="{ row }"><el-tag :type="row.visible ? 'success' : 'info'" effect="plain">{{ row.visible ? '显示' : '隐藏' }}</el-tag></template></el-table-column>
        <el-table-column v-if="auth.can('menu:update')" label="操作" width="104"><template #default="{ row }"><el-button link type="primary" @click="open(row as Models['MenuItem'])">编辑</el-button></template></el-table-column>
      </el-table>
      <ListFoot :page="page" :page-size="pageSize" :total="total" :busy="busy" :failed="failed" @change="reload" />
    </section>
    <el-dialog v-model="show" title="编辑菜单" width="min(92vw, 460px)" destroy-on-close :show-close="!saving" :close-on-click-modal="false" :close-on-press-escape="!saving">
      <el-form label-position="top" @submit.prevent="save">
        <el-form-item label="关联路由"><code>{{ current?.path }}</code></el-form-item>
        <el-form-item label="菜单名称"><el-input v-model="form.label" maxlength="80" /></el-form-item>
        <el-form-item label="排序（数值越小越靠前）"><el-input-number v-model="form.sort" :min="0" :max="9999" :precision="0" /></el-form-item>
        <el-form-item label="在导航中可见"><el-switch v-model="form.visible" active-text="显示" inactive-text="隐藏" /></el-form-item>
      </el-form>
      <template #footer><el-button :disabled="saving" @click="show = false">取消</el-button><el-button type="primary" :loading="saving" @click="save">保存</el-button></template>
    </el-dialog>
  </div>
</template>
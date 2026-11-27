<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { api, feedback, type Models, result } from '../api/client';
import ListFoot from '../components/ListFoot.vue';
import { useSession } from '../session';
import { usePage } from '../usePage';
const auth = useSession();
const { rows, page, pageSize, total, busy, failed, reload } = usePage(query => result(api.GET('/api/v1/roles', { params: { query } })));
const permissions = ref<Models['PermissionItem'][]>([]), available = ref(false), fetching = ref(false);
const show = ref(false), saving = ref(false), removing = ref<string>(), current = ref<Models['RoleItem']>();
const form = reactive<Models['RoleInput']>({ name: '', permissionCodes: [] });
async function loadPermissions() {
  if (fetching.value) return;
  fetching.value = true;
  try {
    const all: Models['PermissionItem'][] = [];
    for (let p = 1; ; p++) {
      const data = await result(api.GET('/api/v1/roles/permissions', { params: { query: { page: p, pageSize: 100 } } }));
      all.push(...data.items);
      if (!data.items.length || p * 100 >= data.total) break;
    }
    permissions.value = all; available.value = true;
  } catch (error) { feedback(error); }
  finally { fetching.value = false; }
}
onMounted(loadPermissions);
function open(role?: Models['RoleItem']) {
  current.value = role; form.name = role?.name ?? ''; form.permissionCodes = [...(role?.permissionCodes ?? [])]; show.value = true;
  if (!available.value) void loadPermissions();
}
async function save() {
  if (saving.value || !available.value) return;
  const name = form.name.trim();
  if (!name) { ElMessage.warning('请输入角色名称'); return; }
  saving.value = true;
  const body = { name, permissionCodes: form.permissionCodes };
  try {
    if (current.value) await result(api.PUT('/api/v1/roles/{id}', { params: { path: { id: current.value.id } }, body }));
    else await result(api.POST('/api/v1/roles', { body }));
    show.value = false; ElMessage.success('保存成功'); void reload();
  } catch (error) { feedback(error); }
  finally { saving.value = false; }
}
async function remove(role: Models['RoleItem']) {
  if (removing.value) return;
  try { await ElMessageBox.confirm(`确定删除角色「${role.name}」？仍关联用户的角色不能删除。`, '删除角色', { type: 'warning', confirmButtonText: '删除', cancelButtonText: '取消' }); }
  catch { return; }
  removing.value = role.id;
  try { await result(api.DELETE('/api/v1/roles/{id}', { params: { path: { id: role.id } } })); ElMessage.success('角色已删除'); void reload(); }
  catch (error) { feedback(error); }
  finally { removing.value = undefined; }
}
const permissionLabel = (code: string) => permissions.value.find(p => p.code === code)?.label ?? code;
</script>

<template>
  <div class="page-stack">
    <header class="page-heading"><div><div class="eyebrow">系统管理</div><h1>角色与权限</h1><p>用角色组合操作权限。角色授权仅系统管理员可修改。</p></div><el-button v-if="auth.user?.system" type="primary" @click="open()">＋ 新增角色</el-button></header>
    <section class="panel table-panel" aria-label="角色列表">
      <el-table v-loading="busy" :data="rows" row-key="id" :empty-text="failed ? '加载失败' : '暂无角色'">
        <el-table-column prop="name" label="角色名称" min-width="160" show-overflow-tooltip />
        <el-table-column label="类型" width="115"><template #default="{ row }"><el-tag :type="row.system ? 'success' : 'info'" effect="plain">{{ row.system ? '系统内置' : '自定义' }}</el-tag></template></el-table-column>
        <el-table-column label="操作权限" min-width="340"><template #default="{ row }"><div class="tag-line"><el-tag v-for="code in row.permissionCodes" :key="code" size="small" effect="plain">{{ permissionLabel(code) }}</el-tag><span v-if="!row.permissionCodes.length" class="muted">未授权</span></div></template></el-table-column>
        <el-table-column v-if="auth.user?.system" label="操作" width="125"><template #default="{ row }"><template v-if="!row.system"><el-button link type="primary" @click="open(row as Models['RoleItem'])">编辑</el-button><el-button link type="danger" :disabled="!!removing" @click="remove(row as Models['RoleItem'])">删除</el-button></template><span v-else class="muted">不可修改</span></template></el-table-column>
      </el-table>
      <ListFoot :page="page" :page-size="pageSize" :total="total" :busy="busy" :failed="failed" @change="reload" />
    </section>
    <el-dialog v-model="show" :title="current ? '编辑角色' : '新增角色'" width="min(92vw, 520px)" destroy-on-close :show-close="!saving" :close-on-click-modal="false" :close-on-press-escape="!saving">
      <el-form label-position="top" @submit.prevent="save">
        <el-form-item label="角色名称"><el-input v-model="form.name" maxlength="80" /></el-form-item>
        <el-form-item label="操作权限"><el-checkbox-group v-if="available" v-model="form.permissionCodes" class="permission-grid"><el-checkbox v-for="item in permissions" :key="item.code" :value="item.code">{{ item.label }}</el-checkbox></el-checkbox-group><span v-else-if="fetching" class="muted">正在加载权限…</span><el-button v-else link type="primary" @click="loadPermissions">重新加载权限</el-button></el-form-item>
      </el-form>
      <template #footer><el-button :disabled="saving" @click="show = false">取消</el-button><el-button type="primary" :disabled="!available" :loading="saving" @click="save">保存</el-button></template>
    </el-dialog>
  </div>
</template>
<script setup lang="ts">
import { ref, reactive } from 'vue';
import { ElMessage } from 'element-plus';
import { api, dateTime, feedback, type Models, result } from '../api/client';
import ListFoot from '../components/ListFoot.vue';
import { useSession } from '../session';
import { usePage } from '../usePage';

type User = Models['UserItem'];
type Mode = 'create' | 'edit' | 'roles' | 'password';
const labels: Record<Mode, string> = { create: '新增用户', edit: '编辑用户', roles: '分配角色', password: '重置密码' };
const auth = useSession();
const search = ref(''), applied = ref('');
const { rows, page, pageSize, total, busy, failed, reload } = usePage(query => result(api.GET('/api/v1/users', { params: { query: { ...query, search: applied.value || undefined } } })));
const show = ref(false), mode = ref<Mode>('create'), current = ref<User>(), saving = ref(false), loadingRoles = ref(false), rolesReady = ref(false);
const availableRoles = ref<Models['RoleItem'][]>([]);
const form = reactive({ username: '', displayName: '', password: '', active: true, roleIds: [] as string[] });
function applySearch() { applied.value = search.value.trim(); void reload(1); }
async function open(kind: Mode, user?: User) {
  mode.value = kind; current.value = user;
  Object.assign(form, { username: user?.username ?? '', displayName: user?.displayName ?? '', password: '', active: user?.active ?? true, roleIds: user?.roles.map(role => role.id) ?? [] });
  show.value = true;
  if (kind !== 'roles') return;
  const options: Models['RoleItem'][] = [];
  loadingRoles.value = true; rolesReady.value = false;
  try {
    for (let p = 1; ; p++) {
      const value = await result(api.GET('/api/v1/roles', { params: { query: { page: p, pageSize: 100 } } }));
      options.push(...value.items);
      if (!value.items.length || p * 100 >= value.total) break;
    }
    availableRoles.value = options; rolesReady.value = true;
  } catch (error) { feedback(error); }
  finally { loadingRoles.value = false; }
}
async function save() {
  if (saving.value || loadingRoles.value || (mode.value === 'roles' && !rolesReady.value)) return;
  const displayName = form.displayName.trim(), username = form.username.trim();
  if (mode.value === 'create' && !/^[a-z0-9][a-z0-9_.-]{2,31}$/.test(username)) { ElMessage.warning('账号须为 3 至 32 位小写字母、数字或 ._-'); return; }
  if (['create', 'edit'].includes(mode.value) && !displayName) { ElMessage.warning('请输入显示名称'); return; }
  if (['create', 'password'].includes(mode.value) && Array.from(form.password).length < 12) { ElMessage.warning('密码至少需要 12 位'); return; }
  saving.value = true;
  const id = current.value?.id;
  try {
    if (mode.value === 'create') await result(api.POST('/api/v1/users', { body: { username, displayName, password: form.password } }));
    else if (id) {
      const params = { path: { id } };
      if (mode.value === 'edit') await result(api.PATCH('/api/v1/users/{id}', { params, body: { displayName, active: form.active } }));
      if (mode.value === 'roles') await result(api.PUT('/api/v1/users/{id}/roles', { params, body: { roleIds: form.roleIds } }));
      if (mode.value === 'password') await result(api.PUT('/api/v1/users/{id}/password', { params, body: { password: form.password } }));
    }
    form.password = ''; show.value = false; ElMessage.success('保存成功');
    void reload(mode.value === 'create' ? 1 : page.value);
    if (id === auth.user?.id) void auth.refresh().catch(feedback);
  } catch (error) { feedback(error); }
  finally { saving.value = false; }
}
</script>

<template>
  <div class="page-stack">
    <header class="page-heading"><div><div class="eyebrow">系统管理</div><h1>用户管理</h1><p>维护后台账号、启用状态和角色关联。</p></div><el-button v-if="auth.can('user:create')" type="primary" @click="open('create')">＋ 新增用户</el-button></header>
    <section class="panel table-panel" aria-label="用户列表">
      <form class="toolbar" @submit.prevent="applySearch"><el-input v-model="search" clearable maxlength="80" placeholder="搜索账号或显示名称" aria-label="搜索账号或显示名称" /><el-button native-type="submit">搜索</el-button></form>
      <el-table v-loading="busy" :data="rows" row-key="id" :empty-text="failed ? '加载失败' : '暂无用户'">
        <el-table-column prop="username" label="账号" min-width="130" show-overflow-tooltip />
        <el-table-column prop="displayName" label="显示名称" min-width="145" show-overflow-tooltip />
        <el-table-column label="状态" width="102"><template #default="{ row }"><el-tag :type="row.active ? 'success' : 'info'" effect="plain">{{ row.active ? '已启用' : '已禁用' }}</el-tag></template></el-table-column>
        <el-table-column label="角色" min-width="160"><template #default="{ row }"><div class="tag-line"><el-tag v-for="role in (row as User).roles" :key="role.id" size="small" effect="plain">{{ role.name }}</el-tag><span v-if="!row.roles.length" class="muted">未分配</span></div></template></el-table-column>
        <el-table-column label="创建时间" min-width="165"><template #default="{ row }">{{ dateTime(row.createdAt) }}</template></el-table-column>
        <el-table-column v-if="auth.user?.system || auth.can('user:update')" label="操作" min-width="228"><template #default="{ row }">
          <el-button v-if="auth.can('user:update') && (auth.user?.system || !(row as User).roles.some(role => role.system))" link type="primary" @click="open('edit', row as User)">编辑</el-button>
          <el-button v-if="auth.user?.system" link type="primary" @click="open('roles', row as User)">分配角色</el-button><el-button v-if="auth.user?.system" link type="primary" @click="open('password', row as User)">重置密码</el-button>
        </template></el-table-column>
      </el-table>
      <ListFoot :page="page" :page-size="pageSize" :total="total" :busy="busy" :failed="failed" @change="reload" />
    </section>
    <el-dialog v-model="show" :title="labels[mode]" width="min(92vw, 490px)" destroy-on-close :show-close="!saving" :close-on-click-modal="false" :close-on-press-escape="!saving" @closed="form.password = ''">
      <el-form label-position="top" @submit.prevent="save">
        <el-form-item v-if="mode === 'create'" label="账号"><el-input v-model="form.username" maxlength="32" placeholder="小写字母、数字或 ._-" /></el-form-item>
        <el-form-item v-if="mode === 'create' || mode === 'edit'" label="显示名称"><el-input v-model="form.displayName" maxlength="80" /></el-form-item>
        <el-form-item v-if="mode === 'edit'" label="启用状态"><el-switch v-model="form.active" active-text="启用" inactive-text="禁用" /></el-form-item>
        <el-form-item v-if="mode === 'create' || mode === 'password'" :label="mode === 'create' ? '初始密码' : '新密码'"><el-input v-model="form.password" type="password" show-password maxlength="128" autocomplete="new-password" placeholder="至少 12 位" /></el-form-item>
        <p v-if="mode === 'password'" class="muted">保存后，{{ current?.username }} 的所有现有会话将立即失效。</p>
        <el-form-item v-if="mode === 'roles'" label="角色"><el-select v-model="form.roleIds" filterable multiple :multiple-limit="50" :loading="loadingRoles" :disabled="!rolesReady" :placeholder="rolesReady ? '选择一个或多个角色' : '角色列表未就绪'"><el-option v-for="role in availableRoles" :key="role.id" :label="role.name" :value="role.id" /></el-select></el-form-item>
      </el-form>
      <template #footer><el-button :disabled="saving" @click="show = false">取消</el-button><el-button type="primary" :loading="saving" :disabled="mode === 'roles' && !rolesReady" @click="save">保存</el-button></template>
    </el-dialog>
  </div>
</template>
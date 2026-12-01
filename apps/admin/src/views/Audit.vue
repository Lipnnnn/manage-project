<script setup lang="ts">
import { reactive } from 'vue';
import { ElMessage } from 'element-plus';
import { api, dateTime, type Models, result } from '../api/client';
import ListFoot from '../components/ListFoot.vue';
import { usePage } from '../usePage';
type Action = Models['AuditItem']['action'];
type Outcome = 'success' | 'failure';
const actions: Record<Action, string> = {
  'auth.login': '登录', 'auth.logout': '退出登录', 'user.create': '新增用户', 'user.update': '编辑用户',
  'user.roles': '分配角色', 'user.password.reset': '重置密码', 'file.upload': '上传文件', 'file.update': '设置文件公开状态', 'file.delete': '删除文件', 'role.create': '新增角色', 'role.update': '修改角色权限',
  'role.delete': '删除角色', 'menu.update': '编辑菜单', 'post.create': '新建文章', 'post.update': '编辑文章', 'post.delete': '删除文章',
};
const filters = reactive({ action: '' as Action | '', outcome: '' as Outcome | '', actorId: '' });
let applied = { ...filters };
const { rows, page, pageSize, total, busy, failed, reload } = usePage(query => result(api.GET('/api/v1/audit-logs', { params: { query: { ...query, action: applied.action || undefined, outcome: applied.outcome || undefined, actorId: applied.actorId || undefined } } })));
function search() {
  const actorId = filters.actorId.trim();
  if (actorId && !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(actorId)) { ElMessage.warning('操作者 ID 格式无效'); return; }
  applied = { ...filters, actorId: actorId.toLowerCase() }; void reload(1);
}
function reset() { Object.assign(filters, { action: '', outcome: '', actorId: '' }); search(); }
const actionLabel = (key: Action) => actions[key] ?? key;
</script>

<template>
  <div class="page-stack">
    <header class="page-heading">
      <div>
        <div class="eyebrow">系统管理</div>
        <h1>操作日志</h1>
        <p>查看认证与关键管理操作，使用请求 ID 对照排查。</p>
      </div>
    </header>
    <section class="panel table-panel" aria-label="操作日志列表">
      <form class="toolbar audit-toolbar" @submit.prevent="search">
        <el-select v-model="filters.action" clearable placeholder="全部动作" aria-label="操作类型"><el-option
            v-for="(label, key) in actions" :key="key" :label="label" :value="key" /></el-select>
        <el-select v-model="filters.outcome" clearable placeholder="全部结果" aria-label="操作结果"><el-option label="成功"
            value="success" /><el-option label="失败" value="failure" /></el-select>
        <el-input v-model="filters.actorId" clearable maxlength="36" placeholder="操作者 ID" aria-label="操作者 ID" />
        <el-button type="primary" native-type="submit">筛选</el-button><el-button @click="reset">重置</el-button>
      </form>
      <el-table v-loading="busy" :data="rows" row-key="id" :empty-text="failed ? '加载失败' : '暂无操作记录'">
        <el-table-column label="时间" min-width="166"><template #default="{ row }">{{ dateTime(row.createdAt)
            }}</template></el-table-column>
        <el-table-column label="操作者" min-width="140" show-overflow-tooltip><template #default="{ row }"><span
              :title="row.actorId ?? ''">{{ row.actorName ?? '未识别' }}</span></template></el-table-column>
        <el-table-column label="动作" min-width="129"><template #default="{ row }">{{ actionLabel(row.action)
            }}</template></el-table-column>
        <el-table-column label="对象" min-width="160" show-overflow-tooltip><template
            #default="{ row }"><code>{{ row.target ?? '—' }}</code></template></el-table-column>
        <el-table-column label="结果" width="85"><template #default="{ row }"><el-tag
              :type="row.success ? 'success' : 'danger'" effect="plain">{{ row.success ? '成功' : '失败'
              }}</el-tag></template></el-table-column>
        <el-table-column label="请求 ID" min-width="150" show-overflow-tooltip><template
            #default="{ row }"><code>{{ row.requestId }}</code></template></el-table-column>
      </el-table>
      <ListFoot :page="page" :page-size="pageSize" :total="total" :busy="busy" :failed="failed" @change="reload" />
    </section>
  </div>
</template>
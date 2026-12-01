<script setup lang="ts">
import { reactive, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { api, dateTime, feedback, result, uploadFile, type Models } from '../api/client';
import ListFoot from '../components/ListFoot.vue';
import { useSession } from '../session';
import { usePage } from '../usePage';

type Item = Models['FileItem'];
type Kind = Item['kind'];
type Visibility = 'public' | 'private';
const limit = 20 * 1024 * 1024;
const units = ['B', 'KB', 'MB', 'GB'];
const kinds: Kind[] = ['image', 'video', 'audio', 'document', 'archive', 'other'];
const kindLabels: Record<Kind, string> = { image: '图片', video: '视频', audio: '音频', document: '文档', archive: '压缩包', other: '其他' };
const auth = useSession();
const filters = reactive({ search: '', kind: '' as Kind | '', visibility: '' as Visibility | '' });
let applied = { ...filters };
const { rows, page, pageSize, total, busy, failed, reload } = usePage(query => result(api.GET('/api/v1/files', {
  params: { query: { ...query, search: applied.search || undefined, kind: applied.kind || undefined, visibility: applied.visibility || undefined } },
})));
const picker = ref<HTMLInputElement>(), uploading = ref(false), removing = ref(''), toggling = ref('');
function applySearch() { applied = { ...filters, search: filters.search.trim() }; void reload(1); }
function reset() { Object.assign(filters, { search: '', kind: '', visibility: '' }); applySearch(); }
async function pick(event: Event) {
  const input = event.target as HTMLInputElement;
  const files = Array.from(input.files ?? []);
  input.value = '';
  if (!files.length || uploading.value) return;
  uploading.value = true;
  let saved = 0;
  try {
    for (const file of files) {
      if (file.size > limit) { ElMessage.warning(`${file.name} 超过 20 MB，已跳过`); continue; }
      await uploadFile('/api/v1/files', file);
      saved++;
    }
    if (saved) ElMessage.success(`已上传 ${saved} 个文件`);
  } catch (error) { feedback(error); }
  finally { uploading.value = false; if (saved) void reload(1); }
}
async function togglePublic(item: Item) {
  if (toggling.value) return;
  const value = !item.public;
  toggling.value = item.id;
  try {
    await result(api.PATCH('/api/v1/files/{id}', { params: { path: { id: item.id } }, body: { public: value } }));
    ElMessage.success(value ? '已设为公开' : '已设为私有');
    void reload(page.value);
  } catch (error) { feedback(error); }
  finally { toggling.value = ''; }
}
async function remove(item: Item) {
  if (removing.value) return;
  try { await ElMessageBox.confirm(`确定删除「${item.name}」？删除后不可恢复。`, '删除文件', { type: 'warning', confirmButtonText: '删除', cancelButtonText: '取消' }); }
  catch { return; }
  removing.value = item.id;
  try {
    await result(api.DELETE('/api/v1/files/{id}', { params: { path: { id: item.id } } }));
    ElMessage.success('文件已删除');
    void reload();
  } catch (error) { feedback(error); }
  finally { removing.value = ''; }
}
function sizeText(bytes: number) {
  let value = bytes, index = 0;
  while (value >= 1024 && index < units.length - 1) { value /= 1024; index++; }
  return `${index ? value.toFixed(1) : value} ${units[index]}`;
}
const badge = (name: string) => name.includes('.') ? name.split('.').pop()!.toUpperCase().slice(0, 4) : '—';
const link = (item: Item) => `/api/v1/files/${item.id}/content`;
const thumb = (item: Item) => `/api/v1/files/${item.id}/thumbnail?width=160`;
</script>

<template>
  <div class="page-stack">
    <header class="page-heading">
      <div><div class="eyebrow">内容管理</div><h1>文件管理</h1><p>上传时自动归类为图片、视频、文档等类型；标记为公开的文件可通过 <code>/api/v1/public/files</code> 供外部站点读取。单个文件不超过 20 MB。{{ auth.user?.system ? '你是系统管理员，可查看和操作全部上传文件。' : '你只能查看和操作自己上传的文件。' }}</p></div>
      <div v-if="auth.can('file:upload')">
        <input ref="picker" class="file-input" type="file" multiple aria-label="选择要上传的文件" @change="pick" />
        <el-button type="primary" :loading="uploading" @click="picker?.click()">{{ uploading ? '正在上传…' : '＋ 上传文件' }}</el-button>
      </div>
    </header>
    <section class="panel table-panel" aria-label="文件列表">
      <form class="toolbar file-filters" @submit.prevent="applySearch">
        <el-input v-model="filters.search" clearable maxlength="80" placeholder="搜索文件名" aria-label="搜索文件名" />
        <el-select v-model="filters.kind" clearable placeholder="全部类型" aria-label="按类型筛选"><el-option v-for="kind in kinds" :key="kind" :label="kindLabels[kind]" :value="kind" /></el-select>
        <el-select v-model="filters.visibility" clearable placeholder="全部可见性" aria-label="按可见性筛选"><el-option label="公开" value="public" /><el-option label="私有" value="private" /></el-select>
        <el-button native-type="submit">筛选</el-button><el-button @click="reset">重置</el-button>
      </form>
      <el-table v-loading="busy" :data="rows" row-key="id" :empty-text="failed ? '加载失败' : '暂无文件'">
        <el-table-column label="文件名" min-width="235" show-overflow-tooltip><template #default="{ row }"><span class="file-name"><img v-if="row.kind === 'image'" class="file-thumb" :src="thumb(row as Item)" :alt="row.name" loading="lazy" /><span v-else class="file-badge">{{ badge(row.name) }}</span><span class="file-label">{{ row.name }}</span></span></template></el-table-column>
        <el-table-column label="类型" width="98"><template #default="{ row }"><el-tag :type="row.kind === 'image' ? 'success' : row.kind === 'other' ? 'info' : 'primary'" effect="plain" :title="row.mimeType">{{ kindLabels[row.kind as Kind] }}</el-tag></template></el-table-column>
        <el-table-column label="大小" width="96"><template #default="{ row }">{{ sizeText(row.size) }}</template></el-table-column>
        <el-table-column label="公开" width="90"><template #default="{ row }"><el-switch :model-value="row.public" :loading="toggling === row.id" :disabled="!auth.can('file:update')" :aria-label="`公开「${row.name}」`" @change="togglePublic(row as Item)" /></template></el-table-column>
        <el-table-column v-if="auth.user?.system" label="上传者" min-width="120" show-overflow-tooltip><template #default="{ row }">{{ row.uploaderName ?? '—' }}</template></el-table-column>
        <el-table-column label="上传时间" min-width="165"><template #default="{ row }">{{ dateTime(row.createdAt) }}</template></el-table-column>
        <el-table-column label="操作" width="138"><template #default="{ row }">
          <div class="file-actions"><a class="text-link" :href="link(row as Item)" :download="row.name">下载</a><el-button v-if="auth.can('file:delete')" link type="danger" :disabled="!!removing" @click="remove(row as Item)">删除</el-button></div>
        </template></el-table-column>
      </el-table>
      <ListFoot :page="page" :page-size="pageSize" :total="total" :busy="busy" :failed="failed" @change="reload" />
    </section>
  </div>
</template>

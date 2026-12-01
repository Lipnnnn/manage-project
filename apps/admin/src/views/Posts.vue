<script setup lang="ts">
import { computed, nextTick, reactive, ref } from 'vue';
import { ElMessage, ElMessageBox, type InputInstance } from 'element-plus';
import { api, dateTime, feedback, result, type Models } from '../api/client';
import ListFoot from '../components/ListFoot.vue';
import { renderMarkdown } from '../markdown';
import { useSession } from '../session';
import { usePage } from '../usePage';

type Item = Models['PostItem'];
type Detail = Models['PostDetail'];
type Category = Item['category'];
type Status = 'draft' | 'published';
type FileItem = Models['FileItem'];
const categories: Category[] = ['tech', 'life', 'tutorial', 'reading', 'other'];
const categoryLabels: Record<Category, string> = { tech: '技术笔记', life: '生活随笔', tutorial: '教程', reading: '读书笔记', other: '其他' };
const auth = useSession();
const filters = reactive({ search: '', category: '' as Category | '', status: '' as Status | '' });
let applied = { ...filters };
const { rows, page, pageSize, total, busy, failed, reload } = usePage(query => result(api.GET('/api/v1/posts', {
    params: { query: { ...query, search: applied.search || undefined, category: applied.category || undefined, status: applied.status || undefined } },
})));
const show = ref(false), editing = ref<Detail>(), loading = ref(false), saving = ref(false), removing = ref('');
const form = reactive({ title: '', slug: '', summary: '', content: '', category: 'tech' as Category, tags: [] as string[], coverId: '' as string, published: false, pinned: false });
const covers = ref<FileItem[]>([]), loadingCovers = ref(false);
// 正文支持「编辑」「预览」两种视图，预览按个人网站的排版渲染当前草稿
const mode = ref<'edit' | 'preview'>('edit');
const previewHtml = computed(() => renderMarkdown(form.content));
const previewCover = computed(() => form.coverId ? `/api/v1/files/${form.coverId}/content` : '');
const previewMeta = computed(() => editing.value ? `更新于 ${dateTime(editing.value.updatedAt)}` : '尚未保存');
// 插图选图：只读公开文件接口（自带绝对地址，写到正文里在个人网站也能直接加载）
const editor = ref<InputInstance>();
const showImages = ref(false), imageSearch = ref('');
const picker = reactive({ items: [] as Models['PublicFileItem'][], page: 1, pageSize: 24, total: 0, busy: false, failed: false });
async function loadImages(number = picker.page) {
    picker.page = number;
    picker.busy = true;
    picker.failed = false;
    try {
        const value = await result(api.GET('/api/v1/public/files', {
            params: { query: { page: number, pageSize: picker.pageSize, kind: 'image', search: imageSearch.value.trim() || undefined } },
        }));
        picker.items = value.items;
        picker.total = value.total;
    } catch (error) { picker.failed = true; picker.items = []; picker.total = 0; feedback(error); }
    finally { picker.busy = false; }
}
function openImages() { showImages.value = true; imageSearch.value = ''; void loadImages(1); }
function insertImage(file: Models['PublicFileItem']) {
    const alt = file.name.replace(/[[\]]/g, ' ').replace(/\.[^.]+$/, '').trim() || '图片';
    const snippet = `![${alt}](${file.url})`;
    showImages.value = false;
    mode.value = 'edit';
    void nextTick(() => {
        const area = editor.value?.textarea;
        const start = area?.selectionStart ?? form.content.length;
        const end = area?.selectionEnd ?? start;
        form.content = `${form.content.slice(0, start)}${snippet}${form.content.slice(end)}`;
        ElMessage.success('已插入图片');
        if (!area) return;
        void nextTick(() => { area.focus(); area.setSelectionRange(start + snippet.length, start + snippet.length); });
    });
}
function applySearch() { applied = { ...filters, search: filters.search.trim() }; void reload(1); }
function reset() { Object.assign(filters, { search: '', category: '', status: '' }); applySearch(); }
async function open(item?: Item) {
    show.value = true;
    mode.value = 'edit';
    editing.value = undefined;
    loading.value = !!item;
    Object.assign(form, { title: '', slug: '', summary: '', content: '', category: 'tech' as Category, tags: [], coverId: '', published: false, pinned: false });
    void loadCovers();
    if (!item) return;
    try {
        const detail = await result(api.GET('/api/v1/posts/{id}', { params: { path: { id: item.id } } }));
        editing.value = detail;
        Object.assign(form, {
            title: detail.title, slug: detail.slug, summary: detail.summary, content: detail.content,
            category: detail.category as Category, tags: [...detail.tags], coverId: detail.coverId ?? '', published: detail.published, pinned: detail.pinned,
        });
    } catch (error) { show.value = false; feedback(error); }
    finally { loading.value = false; }
}
async function loadCovers() {
    if (loadingCovers.value || covers.value.length) return;
    loadingCovers.value = true;
    try {
        const value = await result(api.GET('/api/v1/files', { params: { query: { kind: 'image', visibility: 'public', pageSize: 100 } } }));
        covers.value = value.items;
    } catch (error) { feedback(error); }
    finally { loadingCovers.value = false; }
}
async function save() {
    if (saving.value || loading.value) return;
    const title = form.title.trim(), summary = form.summary.trim(), slug = form.slug.trim();
    if (!title) { ElMessage.warning('请输入标题'); return; }
    if (!summary) { ElMessage.warning('请输入摘要'); return; }
    if (!form.content.trim()) { ElMessage.warning('请输入正文'); return; }
    if (slug && !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) { ElMessage.warning('slug 只能包含小写字母、数字和连字符'); return; }
    saving.value = true;
    const body = { title, summary, slug: slug || undefined, content: form.content, category: form.category, tags: form.tags, coverId: form.coverId || null, published: form.published, pinned: form.pinned };
    try {
        if (editing.value) await result(api.PUT('/api/v1/posts/{id}', { params: { path: { id: editing.value.id } }, body }));
        else await result(api.POST('/api/v1/posts', { body }));
        ElMessage.success(form.published ? '已保存并发布' : '已保存为草稿');
        show.value = false;
        void reload(editing.value ? page.value : 1);
    } catch (error) { feedback(error); }
    finally { saving.value = false; }
}
async function remove(item: Item) {
    if (removing.value) return;
    try { await ElMessageBox.confirm(`确定删除「${item.title}」？删除后公开页面将无法访问。`, '删除文章', { type: 'warning', confirmButtonText: '删除', cancelButtonText: '取消' }); }
    catch { return; }
    removing.value = item.id;
    try {
        await result(api.DELETE('/api/v1/posts/{id}', { params: { path: { id: item.id } } }));
        ElMessage.success('文章已删除');
        void reload();
    } catch (error) { feedback(error); }
    finally { removing.value = ''; }
}
const coverName = (id?: string | null) => covers.value.find(file => file.id === id)?.name ?? '';
</script>

<template>
    <div class="page-stack">
        <header class="page-heading">
            <div>
                <div class="eyebrow">内容管理</div>
                <h1>博客管理</h1>
                <p>撰写技术笔记、生活随笔、教程与读书笔记；正文使用 Markdown，发布后可通过 <code>/api/v1/public/posts</code> 供个人网站读取，草稿不会对外公开。{{
                    auth.user?.system ? '你是系统管理员，可管理全部文章。' : '你只能查看和编辑自己创建的文章。' }}</p>
            </div>
            <div v-if="auth.can('post:create')"><el-button type="primary" @click="open()">＋ 新建文章</el-button></div>
        </header>
        <section class="panel table-panel" aria-label="文章列表">
            <form class="toolbar post-filters" @submit.prevent="applySearch">
                <el-input v-model="filters.search" clearable maxlength="80" placeholder="搜索标题或摘要"
                    aria-label="搜索标题或摘要" />
                <el-select v-model="filters.category" clearable placeholder="全部分类" aria-label="按分类筛选"><el-option
                        v-for="item in categories" :key="item" :label="categoryLabels[item]"
                        :value="item" /></el-select>
                <el-select v-model="filters.status" clearable placeholder="全部状态" aria-label="按状态筛选"><el-option
                        label="已发布" value="published" /><el-option label="草稿" value="draft" /></el-select>
                <el-button native-type="submit">筛选</el-button><el-button @click="reset">重置</el-button>
            </form>
            <el-table v-loading="busy" :data="rows" row-key="id" :empty-text="failed ? '加载失败' : '暂无文章'">
                <el-table-column label="标题" min-width="260" show-overflow-tooltip><template #default="{ row }"><span
                            class="file-name"><img v-if="row.coverUrl" class="file-thumb" :src="row.coverUrl"
                                :alt="row.title" loading="lazy" /><el-tag v-if="row.pinned" size="small" type="warning"
                                effect="plain">置顶</el-tag><span class="file-label">{{ row.title
                                }}</span></span></template></el-table-column>
                <el-table-column label="分类" width="112"><template #default="{ row }"><el-tag effect="plain">{{
                    categoryLabels[row.category as Category] }}</el-tag></template></el-table-column>
                <el-table-column label="标签" min-width="150"><template #default="{ row }">
                        <div class="tag-line"><el-tag v-for="tag in (row as Item).tags" :key="tag" size="small"
                                type="info" effect="plain">{{ tag }}</el-tag><span v-if="!(row as Item).tags.length"
                                class="muted">—</span></div>
                    </template></el-table-column>
                <el-table-column label="状态" width="96"><template #default="{ row }"><el-tag
                            :type="row.published ? 'success' : 'info'" effect="plain">{{ row.published ? '已发布' : '草稿'
                            }}</el-tag></template></el-table-column>
                <el-table-column v-if="auth.user?.system" label="作者" min-width="110" show-overflow-tooltip><template
                        #default="{ row }">{{ row.authorName ?? '—' }}</template></el-table-column>
                <el-table-column label="更新时间" min-width="165"><template #default="{ row }">{{ dateTime(row.updatedAt)
                }}</template></el-table-column>
                <el-table-column v-if="auth.can('post:update') || auth.can('post:delete')" label="操作"
                    width="130"><template #default="{ row }">
                        <div class="file-actions">
                            <el-button v-if="auth.can('post:update')" link type="primary"
                                @click="open(row as Item)">编辑</el-button>
                            <el-button v-if="auth.can('post:delete')" link type="danger" :disabled="!!removing"
                                @click="remove(row as Item)">删除</el-button>
                        </div>
                    </template></el-table-column>
            </el-table>
            <ListFoot :page="page" :page-size="pageSize" :total="total" :busy="busy" :failed="failed"
                @change="reload" />
        </section>
        <el-drawer v-model="show" :title="editing ? '编辑文章' : '新建文章'" size="min(96vw, 860px)"
            :close-on-click-modal="false" destroy-on-close>
            <div v-loading="loading">
                <el-form label-position="top" @submit.prevent="save">
                    <el-form-item label="标题"><el-input v-model="form.title" maxlength="160" show-word-limit
                            placeholder="一句话说清这篇文章讲什么" /></el-form-item>
                    <el-form-item label="文章路径（slug）"><el-input v-model="form.slug" maxlength="120"
                            placeholder="hello-world；留空自动生成" :disabled="!form.slug && !!editing" /></el-form-item>
                    <div class="post-row">
                        <el-form-item label="分类"><el-select v-model="form.category"><el-option
                                    v-for="item in categories" :key="item" :label="categoryLabels[item]"
                                    :value="item" /></el-select></el-form-item>
                        <el-form-item label="状态"><el-switch v-model="form.published" active-text="发布"
                                inactive-text="草稿" /></el-form-item>
                        <el-form-item label="置顶"><el-switch v-model="form.pinned" /></el-form-item>
                    </div>
                    <el-form-item label="标签">
                        <el-select v-model="form.tags" multiple filterable allow-create default-first-option
                            :reserve-keyword="false" :multiple-limit="8" placeholder="输入后回车，可添加多个" class="post-tags" />
                    </el-form-item>
                    <el-form-item label="封面"><el-select v-model="form.coverId" clearable filterable
                            :loading="loadingCovers" placeholder="从已公开的图片中选择（可选）"><el-option v-for="file in covers"
                                :key="file.id" :label="file.name" :value="file.id" /><el-option
                                v-if="form.coverId && !coverName(form.coverId)" :label="form.coverId"
                                :value="form.coverId" /></el-select></el-form-item>
                    <el-form-item label="摘要"><el-input v-model="form.summary" type="textarea" :rows="2" maxlength="300"
                            show-word-limit placeholder="用于列表展示与搜索引擎描述" /></el-form-item>
                    <el-form-item>
                        <template #label>
                            <div class="post-editor-head">
                                <span>正文（Markdown，{{ form.content.length }} 字符）</span>
                                <span class="post-actions">
                                    <el-button link type="primary" size="small" @click="openImages">插入图片</el-button>
                                    <span class="post-tabs">
                                        <button type="button" class="post-tab" :class="{ active: mode === 'edit' }"
                                            :aria-pressed="mode === 'edit'" @click="mode = 'edit'">编辑</button>
                                        <button type="button" class="post-tab" :class="{ active: mode === 'preview' }"
                                            :aria-pressed="mode === 'preview'" @click="mode = 'preview'">预览</button>
                                    </span>
                                </span>
                            </div>
                        </template>
                        <el-input v-if="mode === 'edit'" ref="editor" v-model="form.content" class="post-editor"
                            type="textarea" :autosize="{ minRows: 18 }" resize="none"
                            placeholder="# 标题&#10;&#10;正文内容…" />
                        <div v-else class="post-preview">
                            <p v-if="!form.content.trim()" class="post-preview-empty">还没有正文，切回「编辑」写下第一段吧。</p>
                            <template v-else>
                                <img v-if="previewCover" class="post-preview-cover" :src="previewCover"
                                    :alt="form.title || '封面'" />
                                <h2 class="post-preview-title">{{ form.title || '（未填写标题）' }}</h2>
                                <div class="post-preview-meta">
                                    <el-tag size="small" effect="plain">{{ categoryLabels[form.category] }}</el-tag>
                                    <el-tag size="small" :type="form.published ? 'success' : 'info'" effect="plain">{{
                                        form.published ? '已发布' : '草稿' }}</el-tag>
                                    <span>{{ previewMeta }}</span>
                                </div>
                                <p v-if="form.summary" class="post-preview-summary">{{ form.summary }}</p>
                                <div v-if="form.tags.length" class="tag-line"><el-tag v-for="tag in form.tags"
                                        :key="tag" size="small" type="info" effect="plain">{{ tag }}</el-tag></div>
                                <article class="markdown-body" v-html="previewHtml"></article>
                            </template>
                        </div>
                    </el-form-item>
                </el-form>
            </div>
            <template #footer><el-button :disabled="saving" @click="show = false">取消</el-button><el-button
                    type="primary" :loading="saving" :disabled="loading" @click="save">保存</el-button></template>
        </el-drawer>
        <el-dialog v-model="showImages" title="插入图片" width="min(92vw, 720px)" destroy-on-close
            :close-on-click-modal="false">
            <form class="toolbar" @submit.prevent="loadImages(1)">
                <el-input v-model="imageSearch" clearable maxlength="80" placeholder="搜索图片名称" aria-label="搜索图片名称" />
                <el-button native-type="submit">搜索</el-button>
            </form>
            <p class="muted image-hint">只列出已公开的图片，插入的是可直接对外访问的完整地址；私有图片请先在文件管理中设为公开。</p>
            <div v-loading="picker.busy" class="image-grid">
                <p v-if="!picker.busy && !picker.items.length" class="muted">
                    {{ picker.failed ? '加载失败，请重试' : '暂无公开图片' }}</p>
                <button v-for="file in picker.items" :key="file.id" type="button" class="image-pick" :title="file.name"
                    @click="insertImage(file)">
                    <img v-if="file.thumbnailUrl" :src="file.thumbnailUrl" :alt="file.name" loading="lazy" />
                    <span>{{ file.name }}</span>
                </button>
            </div>
            <ListFoot :page="picker.page" :page-size="picker.pageSize" :total="picker.total" :busy="picker.busy"
                :failed="picker.failed" @change="loadImages" />
            <template #footer><el-button @click="showImages = false">关闭</el-button></template>
        </el-dialog>
    </div>
</template>

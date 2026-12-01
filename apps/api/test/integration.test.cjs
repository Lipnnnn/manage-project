const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const { rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { PrismaClient } = require('@prisma/client');
const { createApp } = require('../dist/app');
const { seed } = require('../dist/seed');

const target = process.env.TEST_DATABASE_URL;
const origin = 'https://admin.test';
const pass = randomBytes(18).toString('base64url');
const changed = randomBytes(18).toString('base64url');

test('管理后台端到端 API（独立 PostgreSQL schema）', { skip: !target && '请设置 TEST_DATABASE_URL', timeout: 60000 }, async (t) => {
    const schema = `manage_it_${randomBytes(8).toString('hex')}`;
    const url = new URL(target);
    url.searchParams.set('schema', schema);
    process.env.DATABASE_URL = url.toString();
    process.env.APP_ORIGIN = origin;
    process.env.NODE_ENV = 'production';
    const uploads = join(tmpdir(), `manage_it_${randomBytes(6).toString('hex')}`);
    process.env.UPLOAD_DIR = uploads;
    const db = new PrismaClient();
    let app;
    t.after(async () => {
        try { await app?.close(); }
        finally {
            try { await db.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`); }
            finally {
                await db.$disconnect();
                await rm(uploads, { recursive: true, force: true });
            }
        }
    });
    execFileSync(process.execPath, [require.resolve('prisma/build/index.js'), 'migrate', 'deploy'], { stdio: 'pipe', env: process.env });
    await seed(db, pass);
    await seed(db);
    app = await createApp();
    await app.listen(0, '127.0.0.1');
    const base = (await app.getUrl()) + '/api/v1';
    // 公开接口返回的资源地址必须是绝对地址（外部站点域名与 API 不同），此处以监听地址为基准
    const root = base.slice(0, -'/api/v1'.length);

    async function request(path, { method = 'GET', body, session, overrides = {} } = {}) {
        const headers = {
            ...(!['GET', 'HEAD'].includes(method) && { origin, 'x-admin-request': '1' }),
            ...(body !== undefined && { 'content-type': 'application/json' }),
            ...(session && { cookie: session.cookie, 'x-csrf-token': session.csrf }), ...overrides
        };
        const response = await fetch(base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
        const data = response.status === 204 ? undefined : await response.json();
        assert.match(response.headers.get('x-request-id'), /^[\da-f-]{36}$/);
        if (!response.ok) assert.equal(data.requestId, response.headers.get('x-request-id'));
        return { status: response.status, data, headers: response.headers };
    }
    async function login(username, password = pass) {
        const res = await request('/auth/login', { method: 'POST', body: { username, password } });
        assert.equal(res.status, 200, JSON.stringify(res.data));
        const cookie = res.headers.get('set-cookie');
        assert.match(cookie, /^__Host-admin_session=/);
        assert.match(cookie, /; HttpOnly/);
        assert.match(cookie, /; Secure/);
        assert.match(cookie, /; SameSite=Lax/);
        return { cookie: cookie.split(';')[0], csrf: res.data.csrfToken };
    }
    let admin, adminId, member, reader, roleId, memberId;
    await t.test('未认证、登录校验、生产 Cookie、参数错误', async () => {
        assert.equal((await request('/users')).status, 401);
        assert.equal((await request('/users', { method: 'POST', overrides: { origin: '' } })).status, 401);
        const rejected = await request('/auth/login', { method: 'POST', body: { username: 'admin', password: pass }, overrides: { origin: 'https://other.test' } });
        assert.equal(rejected.data.code, 'CSRF_REJECTED');
        assert.equal((await request('/auth/login', { method: 'POST', body: { username: 'admin', password: changed } })).status, 401);
        admin = await login('admin');
        const me = await request('/auth/me', { session: admin });
        assert.equal(me.data.system, true);
        assert.equal(me.data.navigation.length, 7);
        adminId = me.data.id;
        assert.equal((await request('/users?pageSize=0', { session: admin })).data.code, 'INVALID_INPUT');
        assert.equal((await request('/users?page=2&pageSize=1', { session: admin })).data.items.length, 0);
    });

    await t.test('创建角色和用户、验证菜单与直接调用受限、旧会话即时降权', async () => {
        const role = await request('/roles', { method: 'POST', session: admin, body: { name: '用户查看员', permissionCodes: ['user:read'] } });
        assert.equal(role.status, 201);
        roleId = role.data.id;
        const body = { username: 'reader', displayName: '只读用户', password: pass };
        assert.equal((await request('/users', { method: 'POST', session: admin, body, overrides: { 'x-csrf-token': '' } })).data.code, 'CSRF_REJECTED');
        const created = await request('/users', { method: 'POST', session: admin, body });
        assert.equal(created.status, 201);
        assert.ok(!('passwordHash' in created.data));
        memberId = created.data.id;
        assert.equal((await request(`/users/${memberId}/roles`, { method: 'PUT', session: admin, body: { roleIds: [roleId] } })).status, 200);
        member = await login('reader');
        const me = (await request('/auth/me', { session: member })).data;
        assert.deepEqual(me.navigation.map(i => i.pageKey), ['dashboard', 'users']);
        assert.equal((await request('/users?search=reader', { session: member })).data.total, 1);
        assert.equal((await request('/users?search=%25', { session: member })).data.total, 0);
        assert.equal((await request('/users', { method: 'POST', session: member, body })).status, 403);
        assert.equal((await request(`/users/${memberId}/roles`, { method: 'PUT', session: member, body: { roleIds: [] } })).status, 403);
        assert.equal((await request('/audit-logs', { session: member })).status, 403);
        assert.equal((await request(`/roles/${roleId}`, { method: 'PUT', session: admin, body: { name: '用户查看员', permissionCodes: [] } })).status, 200);
        assert.equal((await request('/users', { session: member })).status, 403);
        assert.deepEqual((await request('/auth/me', { session: member })).data.permissions, []);
    });

    await t.test('文件分类、缩略图、公开访问与删除', async () => {
        const sharp = require('sharp');
        const { existsSync } = require('node:fs');
        const form = (name, content, type = 'text/plain') => {
            const body = new FormData();
            body.append('file', new Blob([content], { type }), name);
            return body;
        };
        const upload = (body, session, csrf = session.csrf) => fetch(base + '/files', {
            method: 'POST', body, headers: { origin, 'x-admin-request': '1', 'x-csrf-token': csrf, cookie: session.cookie },
        });
        assert.equal((await upload(form('a.txt', 'x'), member)).status, 403);
        assert.equal((await upload(form('a.txt', 'x'), admin, '')).status, 403);

        const created = await upload(form('集成测试 说明.txt', '文件管理集成测试内容'), admin);
        assert.equal(created.status, 201, JSON.stringify(await created.clone().json()));
        const item = await created.json();
        assert.equal(item.name, '集成测试 说明.txt');
        assert.equal(item.kind, 'document');
        assert.equal(item.mimeType, 'text/plain');
        assert.equal(item.size, Buffer.byteLength('文件管理集成测试内容'));
        assert.equal(item.public, false);
        assert.equal(item.uploaderName, '系统管理员');
        const content = await fetch(base + `/files/${item.id}/content`, { headers: { cookie: admin.cookie } });
        assert.equal(content.status, 200);
        assert.match(content.headers.get('content-disposition'), /^attachment; filename=/);
        assert.equal(await content.text(), '文件管理集成测试内容');

        const png = await sharp({ create: { width: 40, height: 20, channels: 3, background: { r: 30, g: 101, b: 74 } } }).png().toBuffer();
        const uploaded = await upload(form('集成测试 图片.png', png, 'image/png'), admin);
        assert.equal(uploaded.status, 201);
        const photo = await uploaded.json();
        assert.equal(photo.kind, 'image');
        assert.equal(photo.width, 40);
        assert.equal(photo.height, 20);
        assert.equal((await request('/files?kind=image', { session: admin })).data.total, 1);
        assert.equal((await request('/files?kind=archive', { session: admin })).data.total, 0);
        const thumb = await fetch(base + `/files/${photo.id}/thumbnail?width=160`, { headers: { cookie: admin.cookie } });
        assert.equal(thumb.status, 200);
        assert.equal(thumb.headers.get('content-type'), 'image/webp');

        assert.equal((await fetch(base + `/public/files/${photo.id}/content`)).status, 404);
        assert.equal((await (await fetch(base + '/public/files?kind=image')).json()).total, 0);
        assert.equal((await request(`/files/${photo.id}`, { method: 'PATCH', session: member, body: { public: true } })).status, 403);
        const published = await request(`/files/${photo.id}`, { method: 'PATCH', session: admin, body: { public: true } });
        assert.equal(published.status, 200);
        assert.equal(published.data.public, true);
        const gallery = await fetch(base + '/public/files?kind=image');
        assert.equal(gallery.headers.get('access-control-allow-origin'), '*');
        const listed = await gallery.json();
        assert.equal(listed.total, 1);
        assert.equal(listed.items[0].url, `${root}/api/v1/public/files/${photo.id}/content`);
        assert.equal(listed.items[0].thumbnailUrl, `${root}/api/v1/public/files/${photo.id}/thumbnail`);
        // 公开列表支持按名称搜索，插图选择器依赖这个参数
        assert.equal((await (await fetch(base + '/public/files?kind=image&search=' + encodeURIComponent(photo.name))).json()).total, 1);
        assert.equal((await (await fetch(base + '/public/files?kind=image&search=zzz-not-exists')).json()).total, 0);
        const open = await fetch(base + `/public/files/${photo.id}/content`);
        assert.equal(open.status, 200);
        assert.equal(open.headers.get('content-security-policy'), 'sandbox');
        const openThumb = await fetch(base + `/public/files/${photo.id}/thumbnail?width=320`);
        assert.equal(openThumb.status, 200);
        assert.equal(openThumb.headers.get('content-type'), 'image/webp');

        assert.equal((await request(`/files/${photo.id}`, { method: 'DELETE', session: member })).status, 403);
        assert.equal((await request(`/files/${photo.id}`, { method: 'DELETE', session: admin })).status, 204);
        assert.equal((await fetch(base + `/public/files/${photo.id}/content`)).status, 404);
        assert.ok(!existsSync(join(uploads, 'thumbs', photo.id)));
        assert.equal((await request(`/files/${item.id}`, { method: 'DELETE', session: admin })).status, 204);
        assert.equal((await request('/files?pageSize=100', { session: admin })).data.total, 0);
    });

    await t.test('文件数据隔离：普通用户只见本人上传，系统管理员见全部', async () => {
        const form = (name, content) => {
            const body = new FormData();
            body.append('file', new Blob([content], { type: 'text/plain' }), name);
            return body;
        };
        const upload = (body, session) => fetch(base + '/files', {
            method: 'POST', body, headers: { origin, 'x-admin-request': '1', 'x-csrf-token': session.csrf, cookie: session.cookie },
        });
        const role = await request('/roles', { method: 'POST', session: admin, body: { name: '文件操作员', permissionCodes: ['file:read', 'file:upload', 'file:update', 'file:delete'] } });
        assert.equal(role.status, 201);
        const created = await request('/users', { method: 'POST', session: admin, body: { username: 'uploader', displayName: '上传员', password: pass } });
        assert.equal(created.status, 201);
        assert.equal((await request(`/users/${created.data.id}/roles`, { method: 'PUT', session: admin, body: { roleIds: [role.data.id] } })).status, 200);
        const uploader = await login('uploader');

        const own = await upload(form('uploader.txt', 'uploader'), uploader);
        assert.equal(own.status, 201);
        const ownItem = await own.json();
        assert.equal(ownItem.uploaderName, '上传员');
        const other = await upload(form('admin.txt', 'admin'), admin);
        assert.equal(other.status, 201);
        const otherItem = await other.json();

        const mine = await request('/files?pageSize=100', { session: uploader });
        assert.equal(mine.data.total, 1);
        assert.equal(mine.data.items[0].id, ownItem.id);
        assert.equal((await request('/files?pageSize=100', { session: admin })).data.total, 2);

        const cookie = { cookie: uploader.cookie };
        assert.equal((await fetch(base + `/files/${ownItem.id}/content`, { headers: cookie })).status, 200);
        assert.equal((await fetch(base + `/files/${otherItem.id}/content`, { headers: cookie })).status, 404);
        assert.equal((await fetch(base + `/files/${otherItem.id}/thumbnail?width=160`, { headers: cookie })).status, 404);
        assert.equal((await request(`/files/${otherItem.id}`, { method: 'PATCH', session: uploader, body: { public: true } })).status, 404);
        assert.equal((await request(`/files/${otherItem.id}`, { method: 'DELETE', session: uploader })).status, 404);
        assert.equal((await request('/files?search=admin.txt', { session: uploader })).data.total, 0);

        assert.equal((await request(`/files/${ownItem.id}`, { method: 'DELETE', session: admin })).status, 204);
        assert.equal((await request(`/files/${otherItem.id}`, { method: 'DELETE', session: admin })).status, 204);
        assert.equal((await request('/files?pageSize=100', { session: admin })).data.total, 0);
    });

    await t.test('博客文章：草稿不外泄、发布公开、封面与 slug 校验', async () => {
        const sharp = require('sharp');
        const draft = { title: '集成测试 草稿', summary: '这是一条集成测试摘要', content: '# 草稿\n\n正文内容', category: 'tech', tags: ['测试'], published: false, pinned: false };
        const created = await request('/posts', { method: 'POST', session: admin, body: draft });
        assert.equal(created.status, 201, JSON.stringify(created.data));
        const item = created.data;
        assert.match(item.slug, /^p-[0-9a-f]{8}$/);
        assert.equal(item.published, false);
        assert.equal(item.publishedAt, null);
        assert.equal(item.coverUrl, null);
        assert.equal((await fetch(base + `/public/posts/${item.slug}`)).status, 404);
        assert.equal((await (await fetch(base + '/public/posts')).json()).total, 0);
        assert.equal((await request('/posts?status=draft', { session: admin })).data.total, 1);
        assert.equal((await request(`/posts/${item.id}`, { session: admin })).data.content, '# 草稿\n\n正文内容');
        assert.equal((await request('/posts', { session: member })).status, 403);

        const png = await sharp({ create: { width: 8, height: 8, channels: 3, background: { r: 10, g: 80, b: 60 } } }).png().toBuffer();
        const form = new FormData();
        form.append('file', new Blob([png], { type: 'image/png' }), 'cover.png');
        const image = await fetch(base + '/files', { method: 'POST', body: form, headers: { origin, 'x-admin-request': '1', 'x-csrf-token': admin.csrf, cookie: admin.cookie } });
        assert.equal(image.status, 201);
        const cover = await image.json();
        const coverRejected = await request('/posts', { method: 'POST', session: admin, body: { ...draft, coverId: cover.id } });
        assert.equal(coverRejected.data.code, 'COVER_NOT_PUBLIC');
        assert.equal((await request(`/files/${cover.id}`, { method: 'PATCH', session: admin, body: { public: true } })).status, 200);

        const published = await request(`/posts/${item.id}`, { method: 'PUT', session: admin, body: { ...draft, slug: 'hello-world', published: true, pinned: true, coverId: cover.id } });
        assert.equal(published.status, 200);
        assert.equal(published.data.slug, 'hello-world');
        assert.ok(published.data.publishedAt);
        assert.equal(published.data.coverUrl, `/api/v1/public/files/${cover.id}/content`);
        const gallery = await fetch(base + '/public/posts?category=tech');
        assert.equal(gallery.headers.get('access-control-allow-origin'), '*');
        const listed = await gallery.json();
        assert.equal(listed.total, 1);
        assert.equal(listed.items[0].url, `${root}/api/v1/public/posts/hello-world`);
        assert.equal(listed.items[0].coverUrl, `${root}/api/v1/public/files/${cover.id}/content`);
        assert.ok(!('content' in listed.items[0]));
        const detail = await fetch(base + '/public/posts/hello-world');
        assert.equal(detail.status, 200);
        const body = await detail.json();
        assert.equal(body.content, '# 草稿\n\n正文内容');
        assert.equal(body.authorName, '系统管理员');
        assert.deepEqual(body.tags, ['测试']);

        assert.equal((await request('/posts', { method: 'POST', session: admin, body: { ...draft, slug: 'hello-world' } })).data.code, 'SLUG_TAKEN');
        assert.equal((await request(`/posts/${item.id}`, { method: 'PUT', session: admin, body: { ...draft, slug: 'hello-world', content: '' } })).status, 400);

        await request(`/posts/${item.id}`, { method: 'PUT', session: admin, body: { ...draft, slug: 'hello-world', published: false, coverId: cover.id } });
        assert.equal((await fetch(base + '/public/posts/hello-world')).status, 404);
        assert.equal((await request(`/posts/${item.id}`, { method: 'DELETE', session: admin })).status, 204);
        assert.equal((await request(`/files/${cover.id}`, { method: 'DELETE', session: admin })).status, 204);
        assert.equal((await request('/posts?pageSize=100', { session: admin })).data.total, 0);
    });

    await t.test('博客数据隔离：作者仅见本人文章，系统管理员见全部', async () => {
        const role = await request('/roles', { method: 'POST', session: admin, body: { name: '博客作者', permissionCodes: ['post:read', 'post:create', 'post:update', 'post:delete'] } });
        assert.equal(role.status, 201);
        const created = await request('/users', { method: 'POST', session: admin, body: { username: 'writer', displayName: '写作者', password: pass } });
        assert.equal(created.status, 201);
        assert.equal((await request(`/users/${created.data.id}/roles`, { method: 'PUT', session: admin, body: { roleIds: [role.data.id] } })).status, 200);
        const writer = await login('writer');

        const base0 = { summary: '数据隔离测试摘要', content: '数据隔离测试正文', category: 'life', tags: [], published: true, pinned: false };
        const own = await request('/posts', { method: 'POST', session: writer, body: { ...base0, title: '写作者的文章' } });
        assert.equal(own.status, 201);
        assert.equal(own.data.authorName, '写作者');
        const other = await request('/posts', { method: 'POST', session: admin, body: { ...base0, title: '管理员的文章', slug: 'admin-post' } });
        assert.equal(other.status, 201);

        const ownList = await request('/posts?pageSize=100', { session: writer });
        assert.equal(ownList.data.total, 1);
        assert.equal(ownList.data.items[0].id, own.data.id);
        assert.equal((await request('/posts?pageSize=100', { session: admin })).data.total, 2);

        assert.equal((await request(`/posts/${other.data.id}`, { session: writer })).status, 404);
        assert.equal((await request(`/posts/${other.data.id}`, { method: 'PUT', session: writer, body: { ...base0, title: '越权的标题' } })).status, 404);
        assert.equal((await request(`/posts/${other.data.id}`, { method: 'DELETE', session: writer })).status, 404);
        assert.equal((await request('/posts?search=管理员', { session: writer })).data.total, 0);
        assert.equal((await request(`/posts/${own.data.id}`, { session: writer })).status, 200);

        // 公开内容不参与隔离：他人已发布文章仍可被外部读取
        assert.equal((await fetch(base + '/public/posts/admin-post')).status, 200);

        assert.equal((await request(`/posts/${own.data.id}`, { method: 'DELETE', session: admin })).status, 204);
        assert.equal((await request(`/posts/${other.data.id}`, { method: 'DELETE', session: admin })).status, 204);
        assert.equal((await request('/posts?pageSize=100', { session: admin })).data.total, 0);
    });

    await t.test('末位管理员保护、已注册菜单和会话注销/过期/撤销', async () => {
        const update = (id, active) => request(`/users/${id}`, { method: 'PATCH', session: admin, body: { displayName: '更新名称', active } });
        assert.equal((await update(adminId, false)).data.code, 'LAST_ADMIN');
        assert.equal((await request(`/users/${adminId}/roles`, { method: 'PUT', session: admin, body: { roleIds: [] } })).data.code, 'LAST_ADMIN');
        const menu = { label: '账号目录', sort: 11, visible: false };
        assert.equal((await request('/menus/unregistered', { method: 'PATCH', session: admin, body: menu })).status, 404);
        assert.equal((await request('/menus/users', { method: 'PATCH', session: admin, body: menu })).status, 200);
        assert.ok(!(await request('/auth/me', { session: admin })).data.navigation.some(i => i.pageKey === 'users'));
        assert.equal((await request('/users', { session: admin })).status, 200);
        assert.equal((await request(`/users/${memberId}/password`, { method: 'PUT', session: admin, body: { password: changed } })).status, 204);
        assert.equal((await request('/auth/me', { session: member })).status, 401);
        reader = await login('reader', changed);
        await db.session.updateMany({ where: { userId: memberId }, data: { expiresAt: new Date(0) } });
        assert.equal((await request('/auth/me', { session: reader })).status, 401);
        reader = await login('reader', changed);
        assert.equal((await update(memberId, false)).status, 200);
        assert.equal((await request('/auth/me', { session: reader })).status, 401);
        assert.equal(await db.session.count({ where: { userId: memberId } }), 0);
        assert.equal((await update(memberId, true)).status, 200);
        reader = await login('reader', changed);
        assert.equal((await request('/auth/logout', { method: 'POST', session: reader })).status, 204);
        assert.equal((await request('/auth/me', { session: reader })).status, 401);
    });

    await t.test('并发停用两名管理员，最终仍保留一名', async () => {
        const systemRole = await db.role.findFirstOrThrow({ where: { system: true } });
        const second = await request('/users', { method: 'POST', session: admin, body: { username: 'second-admin', displayName: '第二位管理员', password: pass } });
        assert.equal(second.status, 201);
        assert.equal((await request(`/users/${second.data.id}/roles`, { method: 'PUT', session: admin, body: { roleIds: [systemRole.id] } })).status, 200);
        const secondSession = await login('second-admin');
        const disable = (id, session) => request(`/users/${id}`, { method: 'PATCH', session, body: { displayName: '管理员', active: false } });
        const results = await Promise.all([disable(adminId, admin), disable(second.data.id, secondSession)]);
        assert.deepEqual(results.map(result => result.status).sort(), [200, 409]);
        assert.equal(results.find(result => result.status === 409).data.code, 'LAST_ADMIN');
        if (results[0].status === 200) admin = secondSession;
    });

    await t.test('审计筛选不泄露凭据，登录限流生效', async () => {
        const events = await request('/audit-logs?pageSize=100', { session: admin });
        assert.equal(events.status, 200);
        for (const secret of [pass, changed, member.cookie.split('=')[1], member.csrf]) assert.ok(!JSON.stringify(events.data).includes(secret));
        assert.ok(events.data.items.some(e => e.actorId === adminId && e.action === 'user.roles' && e.target === memberId && e.success));
        assert.ok(events.data.items.some(e => e.action === 'auth.logout' && e.actorId === memberId));
        const failures = await request(`/audit-logs?action=auth.login&outcome=failure&actorId=${adminId}`, { session: admin });
        assert.equal(failures.data.total, 1);
        assert.equal(failures.data.items[0].success, false);
        let limited = false;
        for (let i = 0; i < 13; i++) {
            const response = await request('/auth/login', { method: 'POST', body: { username: 'unknown', password: changed } });
            if (response.status === 429) { limited = true; assert.equal(response.data.code, 'LOGIN_RATE_LIMITED'); break; }
            assert.equal(response.status, 401);
        }
        assert.ok(limited);
    });
});
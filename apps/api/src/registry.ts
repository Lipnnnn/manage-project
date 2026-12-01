export const permissions = {
    'user:read': '查看用户',
    'user:create': '创建用户',
    'user:update': '编辑用户',
    'file:read': '查看与下载文件',
    'file:upload': '上传文件',
    'file:update': '设置文件公开状态',
    'file:delete': '删除文件',
    'post:read': '查看文章',
    'post:create': '新建文章',
    'post:update': '编辑文章',
    'post:delete': '删除文章',
    'role:read': '查看角色与权限',
    'menu:read': '查看菜单配置',
    'menu:update': '编辑菜单配置',
    'audit:read': '查看操作日志',
} as const;
export type PermissionCode = keyof typeof permissions;
export const pages = {
    dashboard: { label: '工作台', path: '/', permission: null, sort: 0 },
    users: { label: '用户管理', path: '/users', permission: 'user:read', sort: 10 },
    posts: { label: '博客管理', path: '/posts', permission: 'post:read', sort: 12 },
    files: { label: '文件管理', path: '/files', permission: 'file:read', sort: 15 },
    roles: { label: '角色与权限', path: '/roles', permission: 'role:read', sort: 20 },
    menus: { label: '菜单管理', path: '/menus', permission: 'menu:read', sort: 30 },
    audit: { label: '操作日志', path: '/audit', permission: 'audit:read', sort: 40 },
} as const satisfies Record<string, { label: string; path: string; permission: PermissionCode | null; sort: number }>;
export type PageKey = keyof typeof pages;
export const isPage = (key: string): key is PageKey => Object.hasOwn(pages, key);
export const systemRoleName = '系统管理员';
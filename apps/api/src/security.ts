import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Prisma } from '@prisma/client';
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { argon2id, hash } from 'argon2';
import { appOrigin, cookieName } from './config';
import { Db } from './db';
import { ACCESS, AdminRequest, fail, Principal, PUBLIC } from './http';
import { permissions } from './registry';

export const passwordHash = (password: string) => hash(password, { type: argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 });
export const tokenHash = (token: string) => createHash('sha256').update(token).digest('hex');
export const csrfFor = (token: string) => createHmac('sha256', token).update('manage-project:csrf:v1').digest('hex');

const roles = { include: { role: { include: { permissions: true } } } } as const;
type UserAccess = Prisma.UserGetPayload<{ include: { roles: typeof roles } }>;
const activeAdmin = { active: true, roles: { some: { role: { system: true } } } } as const;
function toPrincipal(user: UserAccess): Principal {
    const system = user.roles.some(({ role }) => role.system);
    const granted = system ? Object.keys(permissions) : user.roles.flatMap(({ role }) => role.permissions.map(p => p.permissionCode)).filter(code => Object.hasOwn(permissions, code));
    return { id: user.id, username: user.username, displayName: user.displayName, system, permissions: [...new Set(granted)].sort() };
}

export async function requireSystem(tx: Prisma.TransactionClient, req: AdminRequest) {
    if (!req.actor?.system || !await tx.user.findFirst({ where: { id: req.actor.id, ...activeAdmin }, select: { id: true } })) {
        fail(403, 'FORBIDDEN', '仅系统管理员可以执行此操作');
    }
}

export async function ensureAnotherAdmin(tx: Prisma.TransactionClient, id: string) {
    if (!await tx.user.findFirst({ where: { id: { not: id }, ...activeAdmin }, select: { id: true } })) {
        fail(409, 'LAST_ADMIN', '至少保留一名启用的系统管理员');
    }
}

@Injectable()
export class SecurityGuard implements CanActivate {
    constructor(private readonly db: Db, private readonly reflector: Reflector) { }

    async canActivate(context: ExecutionContext) {
        const req = context.switchToHttp().getRequest<AdminRequest>();
        const write = !['GET', 'HEAD', 'OPTIONS'].includes(req.method);
        const checkOrigin = () => {
            if (write && (req.get('origin') !== appOrigin() || req.get('x-admin-request') !== '1')) {
                fail(403, 'CSRF_REJECTED', '请求来源未通过校验');
            }
        };
        if (this.reflector.get<boolean>(PUBLIC, context.getHandler())) { checkOrigin(); return true; }
        const cookie = req.headers.cookie?.split(';').map(part => part.trim()).find(part => part.startsWith(`${cookieName()}=`));
        const token = cookie?.slice(cookieName().length + 1);
        if (!token || !/^[\w-]{43}$/.test(token)) fail(401, 'UNAUTHENTICATED', '请先登录');
        const hash = tokenHash(token);
        const record = await this.db.session.findUnique({ where: { tokenHash: hash }, include: { user: { include: { roles } } } });
        if (!record || !record.user.active || record.expiresAt.getTime() <= Date.now()) fail(401, 'UNAUTHENTICATED', '会话已失效，请重新登录');
        const csrf = csrfFor(token);
        if (write) {
            checkOrigin();
            const submitted = req.get('x-csrf-token');
            if (!submitted || !/^[0-9a-f]{64}$/.test(submitted) || !timingSafeEqual(Buffer.from(csrf, 'hex'), Buffer.from(submitted, 'hex'))) {
                fail(403, 'CSRF_REJECTED', '请求校验失败，请刷新后重试');
            }
        }
        req.session = { hash, csrf };
        req.actor = toPrincipal(record.user);
        const access = this.reflector.get<string>(ACCESS, context.getHandler());
        if (access && !(access === 'system' ? req.actor.system : req.actor.permissions.includes(access))) fail(403, 'FORBIDDEN', '没有执行此操作的权限');
        return true;
    }
}
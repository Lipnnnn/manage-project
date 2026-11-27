import { PrismaClient } from '@prisma/client';
import { pages, permissions, systemRoleName } from './registry';
import { passwordHash } from './security';

export async function seed(db: PrismaClient, password?: string, username = 'admin') {
    const role = await db.$transaction(async tx => {
        for (const [code, label] of Object.entries(permissions)) await tx.permission.upsert({ where: { code }, update: { label }, create: { code, label } });
        for (const [pageKey, { label, sort }] of Object.entries(pages)) await tx.menu.upsert({ where: { pageKey }, update: {}, create: { pageKey, label, sort } });
        const role = await tx.role.upsert({ where: { name: systemRoleName }, update: {}, create: { name: systemRoleName, system: true } });
        if (!role.system) throw new Error('已有同名非系统角色，无法初始化系统角色');
        return role;
    });
    const anySystemMember = () => db.userRole.count({ where: { roleId: role.id } });
    if (await anySystemMember()) return;
    if (!password || Array.from(password).length < 12 || Array.from(password).length > 128) throw new Error('首次初始化需要设置 12 至 128 位的 ADMIN_PASSWORD');
    if (!/^[a-z0-9][a-z0-9_.-]{2,31}$/.test(username)) throw new Error('ADMIN_USERNAME 须为 3 至 32 位小写字母、数字或 ._-，并以字母或数字开头');
    const digest = await passwordHash(password);
    await db.$transaction(async tx => {
        if (await tx.userRole.count({ where: { roleId: role.id } })) return;
        await tx.user.create({ data: { username, displayName: systemRoleName, passwordHash: digest, roles: { create: { roleId: role.id } } } });
    }, { isolationLevel: 'Serializable' });
}

if (require.main === module) {
    const db = new PrismaClient();
    seed(db, process.env.ADMIN_PASSWORD, process.env.ADMIN_USERNAME)
        .then(() => console.log('初始化完成'))
        .catch(error => { console.error(error instanceof Error ? error.message : '初始化失败'); process.exitCode = 1; })
        .finally(() => db.$disconnect());
}
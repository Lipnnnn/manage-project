import { spawn } from 'node:child_process';
import { createReadStream } from 'node:fs';
import { open } from 'node:fs/promises';
import { resolve, extname } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { setTimeout } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const cwd = fileURLToPath(new URL('../', import.meta.url));
const compose = ['compose', '--env-file', 'deploy/.env', '-f', 'deploy/compose.yaml'];
const postgresImage = 'postgres:17-alpine';
const docker = (args, stdio) => spawn('docker', args, { cwd, stdio, shell: false });
const completion = child => new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('close', (code, signal) => code === 0 ? resolve() : reject(new Error(`Docker 命令失败（${code ?? signal}）`)));
});
async function capture(args, silent = false) {
    const child = docker(args, ['ignore', 'pipe', silent ? 'ignore' : 'inherit']);
    const closed = completion(child);
    const parts = [];
    child.stdout.on('data', chunk => parts.push(chunk));
    await closed;
    return Buffer.concat(parts).toString('utf8').trim();
}

async function backup(path) {
    // 不覆盖已有文件；备份包含密码哈希，文件仍需加密并存放在受限位置。
    const file = await open(path, 'wx', 0o600);
    try {
        const child = docker([...compose, 'exec', '-T', 'db', 'pg_dump', '-U', 'manage', '-d', 'manage', '-Fc', '--exclude-table-data=public."Session"'], ['ignore', 'pipe', 'inherit']);
        const outcomes = await Promise.allSettled([completion(child), pipeline(child.stdout, file.createWriteStream())]);
        const failure = outcomes.find(outcome => outcome.status === 'rejected');
        if (failure) throw failure.reason;
    } catch (err) {
        throw new Error('备份未完成，请勿使用输出文件', { cause: err });
    } finally {
        await file.close();
    }
    console.log(`备份完成（不包含会话数据）：${path}`);
}

async function drill(path) {
    const file = await open(path, 'r');
    await file.close();
    // 临时容器没有挂载生产卷，也不连接任何应用网络；只恢复受信任的备份。
    const id = await capture(['run', '--rm', '-d', '--network', 'none', '-e', 'POSTGRES_HOST_AUTH_METHOD=trust', postgresImage]);
    try {
        let ready = false;
        for (let attempt = 0; attempt < 30 && !ready; attempt++) {
            try { await capture(['exec', id, 'pg_isready', '-h', '127.0.0.1'], true); ready = true; }
            catch { await setTimeout(1000); }
        }
        if (!ready) throw new Error('临时 PostgreSQL 未就绪');
        await capture(['exec', id, 'createdb', '-U', 'postgres', 'restore_check']);
        const child = docker(['exec', '-i', id, 'pg_restore', '-U', 'postgres', '-d', 'restore_check', '--no-owner', '--no-acl', '--exit-on-error', '--single-transaction'], ['pipe', 'inherit', 'inherit']);
        await Promise.all([completion(child), pipeline(createReadStream(path), child.stdin)]);
        const sql = `SELECT (SELECT count(*) FROM "_prisma_migrations" WHERE finished_at IS NOT NULL),
      (SELECT count(*) FROM "User" u JOIN "UserRole" ur ON ur."userId"=u.id JOIN "Role" r ON r.id=ur."roleId" WHERE u.active AND r.system),
      (SELECT count(*) FROM "Session"), (SELECT count(*) FROM "Menu"), (SELECT count(*) FROM "AuditLog");`;
        const [migrations, admins, sessions, menus, audit] = (await capture(['exec', id, 'psql', '-U', 'postgres', '-d', 'restore_check', '-XAt', '-v', 'ON_ERROR_STOP=1', '-c', sql])).split('|').map(Number);
        if (!(migrations > 0 && admins > 0 && sessions === 0 && menus > 0 && Number.isInteger(audit))) throw new Error('恢复后数据不符合预期');
        console.log(`恢复演练通过：迁移 ${migrations} 条，启用管理员 ${admins} 名，菜单 ${menus} 条，审计 ${audit} 条，无有效会话。`);
    } finally {
        await capture(['stop', id]);
    }
}

const [mode, file] = process.argv.slice(2);
try {
    if (!['backup', 'restore-drill'].includes(mode) || !file || extname(file) !== '.dump') throw new Error('用法：node deploy/database.mjs <backup|restore-drill> <文件.dump>');
    await (mode === 'backup' ? backup : drill)(resolve(file));
} catch (error) {
    console.error(error.message, error.cause?.message ?? '');
    process.exitCode = 1;
}
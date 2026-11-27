import { createApp } from './app';
import { production } from './config';

async function main() {
    const app = await createApp();
    app.enableShutdownHooks();
    await app.listen(Number(process.env.PORT ?? 3000), production() ? '0.0.0.0' : '127.0.0.1');
}
void main().catch(error => { console.error(error instanceof Error ? error.message : 'API 启动失败'); process.exitCode = 1; });
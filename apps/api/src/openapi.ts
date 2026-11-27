import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createApp } from './app';

async function main() {
    const app = await createApp({ generating: true });
    try {
        const doc = SwaggerModule.createDocument(app, new DocumentBuilder().setTitle('通用后台 API').setVersion('1.0').build());
        await writeFile(join(__dirname, 'openapi.json'), JSON.stringify(doc, null, 2));
    } finally { await app.close(); }
}
void main().catch(error => { console.error(error); process.exitCode = 1; });
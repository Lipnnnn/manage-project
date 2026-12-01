import 'reflect-metadata';
import { Controller, Get, Module, ValidationPipe } from '@nestjs/common';
import { APP_GUARD, NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { ApiExcludeEndpoint } from '@nestjs/swagger';
import { randomUUID } from 'node:crypto';
import type { NextFunction, Response } from 'express';
import { AuditModule } from './audit';
import { AuthModule } from './auth';
import { appOrigin, production } from './config';
import { Db, DbModule } from './db';
import { FileModule } from './files';
import { AdminRequest, ErrorFilter, Public } from './http';
import { MenuModule } from './menus';
import { PostModule } from './posts';
import { RoleModule } from './roles';
import { SecurityGuard } from './security';
import { UserModule } from './users';

@Controller('health')
class HealthController {
    constructor(private readonly db: Db) { }
    @Get() @Public() @ApiExcludeEndpoint()
    async check() { await this.db.$queryRaw`SELECT 1`; return { status: 'ok' }; }
}
@Module({
    imports: [DbModule, AuthModule, UserModule, RoleModule, MenuModule, PostModule, FileModule, AuditModule],
    controllers: [HealthController],
    providers: [{ provide: APP_GUARD, useClass: SecurityGuard }],
})
class AppModule { }

export async function createApp({ generating = false } = {}) {
    if (!generating) appOrigin();
    const app = await NestFactory.create<NestExpressApplication>(AppModule, { logger: generating ? false : ['log', 'warn', 'error'] });
    app.setGlobalPrefix('api/v1');
    app.disable('x-powered-by');
    if (production()) app.set('trust proxy', 1);
    app.use((req: AdminRequest, res: Response, next: NextFunction) => {
        req.requestId = randomUUID();
        res.setHeader('X-Request-Id', req.requestId);
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        next();
    });
    // 公开文件接口只读且不携带凭据，允许任意来源读取，便于外部站点直接消费。
    app.use('/api/v1/public', (req: AdminRequest, res: Response, next: NextFunction) => {
        res.setHeader('Access-Control-Allow-Origin', '*');
        if (req.method === 'OPTIONS') {
            res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
            res.setHeader('Access-Control-Max-Age', '86400');
            res.status(204).end();
            return;
        }
        next();
    });
    app.useGlobalFilters(new ErrorFilter());
    app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }));
    return app;
}
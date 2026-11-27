import { Body, Controller, Get, HttpCode, Injectable, Module, Post, Req, Res } from '@nestjs/common';
import { ApiNoContentResponse, ApiOkResponse, ApiOperation, ApiProperty } from '@nestjs/swagger';
import { verify } from 'argon2';
import { randomBytes } from 'node:crypto';
import type { Response } from 'express';
import { IsString, Length, Matches } from 'class-validator';
import { audit } from './audit';
import { cookieName, cookieOptions, sessionAge } from './config';
import { Db } from './db';
import { AdminRequest, fail, Public, StandardErrors } from './http';
import { loadNavigation, NavItem } from './menus';
import { csrfFor, passwordHash, tokenHash } from './security';

class LoginInput {
    @ApiProperty() @Matches(/^[a-z0-9][a-z0-9_.-]{2,31}$/) username!: string;
    @ApiProperty({ format: 'password', writeOnly: true }) @IsString() @Length(1, 128) password!: string;
}
class LoginResult { @ApiProperty() csrfToken!: string; }
class CurrentUser extends LoginResult {
    @ApiProperty() id!: string;
    @ApiProperty() username!: string;
    @ApiProperty() displayName!: string;
    @ApiProperty() system!: boolean;
    @ApiProperty({ type: [String] }) permissions!: string[];
    @ApiProperty({ type: [NavItem] }) navigation!: NavItem[];
}

@Injectable()
class LoginLimiter {
    private readonly hits = new Map<string, number>();
    private nextReset = 0;
    private pending = 0;
    async run<T>(ip: string, task: () => Promise<T>) {
        const now = Date.now();
        if (now >= this.nextReset) { this.hits.clear(); this.nextReset = now + 60_000; }
        const count = this.hits.get(ip) ?? 0;
        if (count >= 12 || this.pending >= 8 || (!count && this.hits.size >= 10_000)) fail(429, 'LOGIN_RATE_LIMITED', '登录请求过多，请稍后重试');
        this.hits.set(ip, count + 1);
        this.pending++;
        try { return await task(); } finally { this.pending--; }
    }
}

@Injectable()
class AuthService {
    private dummyHash?: Promise<string>;
    constructor(private readonly db: Db, private readonly limiter: LoginLimiter) { }
    login(req: AdminRequest, input: LoginInput) {
        return this.limiter.run(req.ip ?? 'unknown', async () => {
            const user = await this.db.user.findUnique({ where: { username: input.username } });
            this.dummyHash ??= passwordHash(randomBytes(32).toString('hex'));
            const dummy = await this.dummyHash;
            const verified = await verify(user?.passwordHash ?? dummy, input.password);
            const token = randomBytes(32).toString('base64url');
            const success = await this.db.atomic(async tx => {
                const current = user && verified ? await tx.user.findUnique({ where: { id: user.id } }) : null;
                if (!current?.active || current.passwordHash !== user?.passwordHash) {
                    await audit(tx, req, 'auth.login', null, false, user?.id);
                    return false;
                }
                await tx.session.deleteMany({ where: { userId: current.id, expiresAt: { lte: new Date() } } });
                await tx.session.create({ data: { userId: current.id, tokenHash: tokenHash(token), expiresAt: new Date(Date.now() + sessionAge) } });
                await audit(tx, req, 'auth.login', current.id, true, current.id);
                return true;
            });
            if (!success) fail(401, 'BAD_CREDENTIALS', '用户名或密码不正确');
            return token;
        });
    }
    async current(req: AdminRequest) {
        return { ...req.actor!, csrfToken: req.session!.csrf, navigation: await loadNavigation(this.db, req.actor!) };
    }
    logout(req: AdminRequest) {
        return this.db.$transaction(async tx => {
            await tx.session.deleteMany({ where: { tokenHash: req.session!.hash } });
            await audit(tx, req, 'auth.logout', req.actor!.id);
        });
    }
}

@Controller('auth') @StandardErrors()
class AuthController {
    constructor(private readonly auth: AuthService) { }

    @Post('login') @Public() @HttpCode(200) @ApiOperation({ operationId: 'login' }) @ApiOkResponse({ type: LoginResult })
    async login(@Req() req: AdminRequest, @Res({ passthrough: true }) res: Response, @Body() input: LoginInput) {
        const token = await this.auth.login(req, input);
        res.cookie(cookieName(), token, { ...cookieOptions(), maxAge: sessionAge });
        return { csrfToken: csrfFor(token) };
    }

    @Get('me') @ApiOperation({ operationId: 'getCurrentUser' }) @ApiOkResponse({ type: CurrentUser })
    current(@Req() req: AdminRequest) { return this.auth.current(req); }

    @Post('logout') @HttpCode(204) @ApiOperation({ operationId: 'logout' }) @ApiNoContentResponse()
    async logout(@Req() req: AdminRequest, @Res({ passthrough: true }) res: Response) {
        await this.auth.logout(req);
        res.clearCookie(cookieName(), cookieOptions());
    }
}
@Module({ controllers: [AuthController], providers: [AuthService, LoginLimiter] })
export class AuthModule { }
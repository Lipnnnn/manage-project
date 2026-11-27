import { Body, Controller, Get, HttpCode, Injectable, Module, Param, ParseUUIDPipe, Patch, Post, Put, Query, Req } from '@nestjs/common';
import { ApiCreatedResponse, ApiNoContentResponse, ApiOkResponse, ApiOperation, ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Prisma } from '@prisma/client';
import { Transform } from 'class-transformer';
import { ArrayMaxSize, ArrayUnique, IsArray, IsBoolean, IsOptional, IsUUID, Length, Matches } from 'class-validator';
import { audit } from './audit';
import { Db } from './db';
import { Access, AdminRequest, fail, PageInfo, PageQuery, paged, StandardErrors, windowOf } from './http';
import { ensureAnotherAdmin, passwordHash, requireSystem } from './security';

const trim = ({ value }: { value: unknown }) => typeof value === 'string' ? value.trim() : value;
class UserQuery extends PageQuery {
    @ApiPropertyOptional({ type: String }) @IsOptional() @Transform(trim) @Length(0, 80) @Matches(/^[^\p{Cc}]*$/u) search?: string;
}
class PasswordInput {
    @ApiProperty({ format: 'password', writeOnly: true, minLength: 12, maxLength: 128 }) @Length(12, 128) password!: string;
}
class NewUser extends PasswordInput {
    @ApiProperty() @Matches(/^[a-z0-9][a-z0-9_.-]{2,31}$/) username!: string;
    @ApiProperty() @Transform(trim) @Length(1, 80) @Matches(/^[^\p{Cc}]+$/u) displayName!: string;
}
class UserUpdate {
    @ApiProperty() @Transform(trim) @Length(1, 80) @Matches(/^[^\p{Cc}]+$/u) displayName!: string;
    @ApiProperty() @IsBoolean() active!: boolean;
}
class UserRoles {
    @ApiProperty({ type: [String], maxItems: 50 }) @IsArray() @ArrayMaxSize(50) @ArrayUnique() @IsUUID('4', { each: true }) roleIds!: string[];
}
class AssignedRole {
    @ApiProperty() id!: string;
    @ApiProperty() name!: string;
    @ApiProperty() system!: boolean;
}
class UserItem {
    @ApiProperty() id!: string;
    @ApiProperty() username!: string;
    @ApiProperty() displayName!: string;
    @ApiProperty() active!: boolean;
    @ApiProperty({ type: String, format: 'date-time' }) createdAt!: Date;
    @ApiProperty({ type: [AssignedRole] }) roles!: AssignedRole[];
}
class UserPage extends PageInfo { @ApiProperty({ type: [UserItem] }) items!: UserItem[]; }

const userSelect = { id: true, username: true, displayName: true, active: true, createdAt: true, roles: { select: { role: { select: { id: true, name: true, system: true } } } } } satisfies Prisma.UserSelect;
const present = ({ roles, ...user }: Prisma.UserGetPayload<{ select: typeof userSelect }>): UserItem => ({ ...user, roles: roles.map(({ role }) => role) });
const findUser = async (tx: Prisma.TransactionClient, id: string) => {
    const user = await tx.user.findUnique({ where: { id }, select: userSelect });
    if (!user) fail(404, 'NOT_FOUND', '用户不存在');
    return present(user);
};

@Injectable()
class UserService {
    constructor(private readonly db: Db) { }
    async list(query: UserQuery) {
        const search = query.search?.replace(/[\\%_]/g, '\\$&');
        const where: Prisma.UserWhereInput = search ? { OR: [{ username: { contains: search, mode: 'insensitive' } }, { displayName: { contains: search, mode: 'insensitive' } }] } : {};
        const [rows, total] = await this.db.$transaction([
            this.db.user.findMany({ where, select: userSelect, ...windowOf(query), orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] }), this.db.user.count({ where }),
        ], { isolationLevel: 'RepeatableRead' });
        return paged(query, rows.map(present), total);
    }
    async create(req: AdminRequest, dto: NewUser) {
        const digest = await passwordHash(dto.password);
        return this.db.$transaction(async tx => {
            const user = await tx.user.create({ data: { username: dto.username, displayName: dto.displayName, passwordHash: digest }, select: userSelect });
            await audit(tx, req, 'user.create', user.id);
            return present(user);
        });
    }
    update(req: AdminRequest, id: string, dto: UserUpdate) {
        return this.db.atomic(async tx => {
            const user = await findUser(tx, id);
            if (user.roles.some(role => role.system)) {
                await requireSystem(tx, req);
                if (user.active && !dto.active) await ensureAnotherAdmin(tx, id);
            }
            const row = await tx.user.update({ where: { id }, data: { displayName: dto.displayName, active: dto.active }, select: userSelect });
            if (!dto.active) await tx.session.deleteMany({ where: { userId: id } });
            await audit(tx, req, 'user.update', id);
            return present(row);
        });
    }
    setRoles(req: AdminRequest, id: string, roleIds: string[]) {
        return this.db.atomic(async tx => {
            await requireSystem(tx, req);
            const user = await findUser(tx, id);
            const proposed = await tx.role.findMany({ where: { id: { in: roleIds } } });
            if (proposed.length !== roleIds.length) fail(400, 'UNKNOWN_ROLE', '存在未知角色');
            if (user.active && user.roles.some(role => role.system) && !proposed.some(role => role.system)) await ensureAnotherAdmin(tx, id);
            await tx.userRole.deleteMany({ where: { userId: id } });
            if (roleIds.length) await tx.userRole.createMany({ data: roleIds.map(roleId => ({ userId: id, roleId })) });
            await audit(tx, req, 'user.roles', id);
            return findUser(tx, id);
        });
    }
    async resetPassword(req: AdminRequest, id: string, password: string) {
        const digest = await passwordHash(password);
        return this.db.atomic(async tx => {
            await requireSystem(tx, req);
            await tx.user.update({ where: { id }, data: { passwordHash: digest } });
            await tx.session.deleteMany({ where: { userId: id } });
            await audit(tx, req, 'user.password.reset', id);
        });
    }
}
@Controller('users') @StandardErrors()
class UserController {
    constructor(private readonly service: UserService) { }
    @Get() @Access('user:read') @ApiOperation({ operationId: 'listUsers' }) @ApiOkResponse({ type: UserPage })
    list(@Query() query: UserQuery) { return this.service.list(query); }
    @Post() @Access('user:create') @ApiOperation({ operationId: 'createUser' }) @ApiCreatedResponse({ type: UserItem })
    create(@Req() req: AdminRequest, @Body() dto: NewUser) { return this.service.create(req, dto); }
    @Patch(':id') @Access('user:update') @ApiOperation({ operationId: 'updateUser' }) @ApiOkResponse({ type: UserItem })
    update(@Req() req: AdminRequest, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UserUpdate) { return this.service.update(req, id, dto); }
    @Put(':id/roles') @Access('system') @ApiOperation({ operationId: 'assignRoles' }) @ApiOkResponse({ type: UserItem })
    roles(@Req() req: AdminRequest, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UserRoles) { return this.service.setRoles(req, id, dto.roleIds); }
    @Put(':id/password') @Access('system') @HttpCode(204) @ApiOperation({ operationId: 'resetPassword' }) @ApiNoContentResponse()
    async reset(@Req() req: AdminRequest, @Param('id', ParseUUIDPipe) id: string, @Body() dto: PasswordInput) { await this.service.resetPassword(req, id, dto.password); }
}
@Module({ controllers: [UserController], providers: [UserService] })
export class UserModule { }
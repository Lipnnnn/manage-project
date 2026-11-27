import { Body, Controller, Delete, Get, HttpCode, Injectable, Module, Param, ParseUUIDPipe, Post, Put, Query, Req } from '@nestjs/common';
import { ApiCreatedResponse, ApiNoContentResponse, ApiOkResponse, ApiOperation, ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { ArrayMaxSize, ArrayUnique, IsArray, IsIn, Length, Matches } from 'class-validator';
import { audit } from './audit';
import { Db } from './db';
import { Access, AdminRequest, fail, PageInfo, PageQuery, paged, StandardErrors, windowOf } from './http';
import { permissions, PermissionCode } from './registry';
import { requireSystem } from './security';

const codes = Object.keys(permissions) as PermissionCode[];
class RoleInput {
    @ApiProperty() @Transform(({ value }) => typeof value === 'string' ? value.trim() : value) @Length(1, 80) @Matches(/^[^\p{Cc}]+$/u) name!: string;
    @ApiProperty({ enum: codes, isArray: true }) @IsArray() @ArrayMaxSize(codes.length) @ArrayUnique() @IsIn(codes, { each: true }) permissionCodes!: PermissionCode[];
}
class RoleItem extends RoleInput {
    @ApiProperty() id!: string;
    @ApiProperty() system!: boolean;
}
class RolePage extends PageInfo { @ApiProperty({ type: [RoleItem] }) items!: RoleItem[]; }
class PermissionItem {
    @ApiProperty({ enum: codes }) code!: PermissionCode;
    @ApiProperty() label!: string;
}
class PermissionPage extends PageInfo { @ApiProperty({ type: [PermissionItem] }) items!: PermissionItem[]; }

const present = ({ permissions: granted, ...role }: { id: string; name: string; system: boolean; permissions: { permissionCode: string }[] }) => ({
    ...role, permissionCodes: role.system ? codes : codes.filter(code => granted.some(p => p.permissionCode === code)),
});
const include = { permissions: true } as const;
@Injectable()
class RoleService {
    constructor(private readonly db: Db) { }
    async list(query: PageQuery) {
        const [rows, total] = await this.db.$transaction([
            this.db.role.findMany({ ...windowOf(query), include, orderBy: [{ system: 'desc' }, { name: 'asc' }] }), this.db.role.count(),
        ], { isolationLevel: 'RepeatableRead' });
        return paged(query, rows.map(present), total);
    }
    save(req: AdminRequest, dto: RoleInput, id?: string) {
        return this.db.atomic(async tx => {
            await requireSystem(tx, req);
            const links = dto.permissionCodes.map(permissionCode => ({ permissionCode }));
            if (id) {
                const existing = await tx.role.findUnique({ where: { id } });
                if (!existing) fail(404, 'NOT_FOUND', '角色不存在');
                if (existing.system) fail(409, 'SYSTEM_ROLE', '系统管理员角色不可修改');
                await tx.rolePermission.deleteMany({ where: { roleId: id } });
            }
            const row = id
                ? await tx.role.update({ where: { id }, data: { name: dto.name, permissions: { create: links } }, include })
                : await tx.role.create({ data: { name: dto.name, permissions: { create: links } }, include });
            await audit(tx, req, id ? 'role.update' : 'role.create', row.id);
            return present(row);
        });
    }
    remove(req: AdminRequest, id: string) {
        return this.db.atomic(async tx => {
            await requireSystem(tx, req);
            const role = await tx.role.findUnique({ where: { id } });
            if (!role) fail(404, 'NOT_FOUND', '角色不存在');
            if (role.system) fail(409, 'SYSTEM_ROLE', '系统管理员角色不可删除');
            if (await tx.userRole.count({ where: { roleId: id } })) fail(409, 'ROLE_IN_USE', '请先解除此角色的用户关联');
            await tx.role.delete({ where: { id } });
            await audit(tx, req, 'role.delete', id);
        });
    }
}
@Controller('roles') @StandardErrors()
class RoleController {
    constructor(private readonly service: RoleService) { }
    @Get() @Access('role:read') @ApiOperation({ operationId: 'listRoles' }) @ApiOkResponse({ type: RolePage })
    list(@Query() query: PageQuery) { return this.service.list(query); }
    @Get('permissions') @Access('role:read') @ApiOperation({ operationId: 'listPermissions' }) @ApiOkResponse({ type: PermissionPage })
    permissions(@Query() query: PageQuery) {
        const { skip, take } = windowOf(query);
        return paged(query, codes.slice(skip, skip + take).map(code => ({ code, label: permissions[code] })), codes.length);
    }
    @Post() @Access('system') @ApiOperation({ operationId: 'createRole' }) @ApiCreatedResponse({ type: RoleItem })
    create(@Req() req: AdminRequest, @Body() dto: RoleInput) { return this.service.save(req, dto); }
    @Put(':id') @Access('system') @ApiOperation({ operationId: 'updateRole' }) @ApiOkResponse({ type: RoleItem })
    update(@Req() req: AdminRequest, @Param('id', ParseUUIDPipe) id: string, @Body() dto: RoleInput) { return this.service.save(req, dto, id); }
    @Delete(':id') @Access('system') @HttpCode(204) @ApiOperation({ operationId: 'deleteRole' }) @ApiNoContentResponse()
    async remove(@Req() req: AdminRequest, @Param('id', ParseUUIDPipe) id: string) { await this.service.remove(req, id); }
}
@Module({ controllers: [RoleController], providers: [RoleService] })
export class RoleModule { }
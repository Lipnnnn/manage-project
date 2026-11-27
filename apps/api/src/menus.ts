import { Body, Controller, Get, Injectable, Module, Param, Patch, Query, Req } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiProperty } from '@nestjs/swagger';
import { IsBoolean, IsInt, Length, Matches, Max, Min } from 'class-validator';
import { Transform } from 'class-transformer';
import { audit } from './audit';
import { Db } from './db';
import { Access, AdminRequest, fail, PageInfo, PageQuery, paged, Principal, StandardErrors, windowOf } from './http';
import { isPage, pages } from './registry';

export class NavItem {
    @ApiProperty() pageKey!: string;
    @ApiProperty() label!: string;
    @ApiProperty() path!: string;
}
export async function loadNavigation(db: Db, principal: Principal) {
    const rows = await db.menu.findMany({ where: { visible: true }, orderBy: [{ sort: 'asc' }, { pageKey: 'asc' }] });
    return rows.flatMap(({ pageKey, label }) => {
        if (!isPage(pageKey)) return [];
        const page = pages[pageKey];
        return page.permission && !principal.permissions.includes(page.permission) ? [] : [{ pageKey, label, path: page.path }];
    });
}
class MenuInput {
    @ApiProperty({ minLength: 1, maxLength: 80 }) @Transform(({ value }) => typeof value === 'string' ? value.trim() : value) @Length(1, 80) @Matches(/^[^\p{Cc}]+$/u) label!: string;
    @ApiProperty({ minimum: 0, maximum: 9999 }) @IsInt() @Min(0) @Max(9999) sort!: number;
    @ApiProperty() @IsBoolean() visible!: boolean;
}
class MenuItem extends NavItem {
    @ApiProperty() sort!: number;
    @ApiProperty() visible!: boolean;
}
class MenuPage extends PageInfo { @ApiProperty({ type: [MenuItem] }) items!: MenuItem[]; }

@Injectable()
class MenuService {
    constructor(private readonly db: Db) { }
    async list(query: PageQuery) {
        const where = { pageKey: { in: Object.keys(pages) } };
        const [rows, total] = await this.db.$transaction([
            this.db.menu.findMany({ where, ...windowOf(query), orderBy: [{ sort: 'asc' }, { pageKey: 'asc' }] }), this.db.menu.count({ where }),
        ], { isolationLevel: 'RepeatableRead' });
        return paged(query, rows.flatMap(row => isPage(row.pageKey) ? [{ ...row, path: pages[row.pageKey].path }] : []), total);
    }
    update(req: AdminRequest, pageKey: string, dto: MenuInput) {
        if (!isPage(pageKey)) fail(404, 'NOT_FOUND', '页面未注册');
        return this.db.$transaction(async tx => {
            const row = await tx.menu.update({ where: { pageKey }, data: { label: dto.label, sort: dto.sort, visible: dto.visible } });
            await audit(tx, req, 'menu.update', pageKey);
            return { ...row, path: pages[pageKey].path };
        });
    }
}
@Controller('menus') @StandardErrors()
class MenuController {
    constructor(private readonly service: MenuService) { }
    @Get() @Access('menu:read') @ApiOperation({ operationId: 'listMenus' }) @ApiOkResponse({ type: MenuPage })
    list(@Query() query: PageQuery) { return this.service.list(query); }

    @Patch(':pageKey') @Access('menu:update') @ApiOperation({ operationId: 'updateMenu' }) @ApiOkResponse({ type: MenuItem })
    update(@Req() req: AdminRequest, @Param('pageKey') pageKey: string, @Body() dto: MenuInput) { return this.service.update(req, pageKey, dto); }
}
@Module({ controllers: [MenuController], providers: [MenuService] })
export class MenuModule { }
import { Controller, Get, Module, Query } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Prisma } from '@prisma/client';
import { IsIn, IsOptional, IsUUID } from 'class-validator';
import { Db } from './db';
import { Access, AdminRequest, PageInfo, PageQuery, StandardErrors, paged, windowOf } from './http';

const actions = ['auth.login', 'auth.logout', 'user.create', 'user.update', 'user.roles', 'user.password.reset', 'file.upload', 'file.update', 'file.delete', 'post.create', 'post.update', 'post.delete', 'role.create', 'role.update', 'role.delete', 'menu.update'] as const;
type Action = typeof actions[number];

export function audit(tx: Prisma.TransactionClient, req: AdminRequest, action: Action, target: string | null, success = true, actorId = req.actor?.id) {
    return tx.auditLog.create({ data: { actorId, action, target, success, requestId: req.requestId } });
}

class AuditQuery extends PageQuery {
    @ApiPropertyOptional({ enum: actions }) @IsOptional() @IsIn(actions) action?: Action;
    @ApiPropertyOptional({ enum: ['success', 'failure'] }) @IsOptional() @IsIn(['success', 'failure']) outcome?: 'success' | 'failure';
    @ApiPropertyOptional({ type: String }) @IsOptional() @IsUUID() actorId?: string;
}
class AuditItem {
    @ApiProperty() id!: string;
    @ApiProperty({ type: String, format: 'date-time' }) createdAt!: Date;
    @ApiProperty({ type: String, nullable: true }) actorId!: string | null;
    @ApiProperty({ type: String, nullable: true }) actorName!: string | null;
    @ApiProperty({ enum: actions }) action!: Action;
    @ApiProperty({ type: String, nullable: true }) target!: string | null;
    @ApiProperty() success!: boolean;
    @ApiProperty() requestId!: string;
}
class AuditPage extends PageInfo { @ApiProperty({ type: [AuditItem] }) items!: AuditItem[]; }

@Controller('audit-logs')
@StandardErrors()
class AuditController {
    constructor(private readonly db: Db) { }
    @Get() @Access('audit:read') @ApiOperation({ operationId: 'listAudit' }) @ApiOkResponse({ type: AuditPage })
    async list(@Query() query: AuditQuery) {
        const where: Prisma.AuditLogWhereInput = { actorId: query.actorId, action: query.action, success: query.outcome && query.outcome === 'success' };
        const [rows, count] = await this.db.$transaction([
            this.db.auditLog.findMany({ where, ...windowOf(query), orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], include: { actor: { select: { displayName: true } } } }),
            this.db.auditLog.count({ where }),
        ], { isolationLevel: 'RepeatableRead' });
        return paged(query, rows.map(({ actor, ...row }) => ({ ...row, actorName: actor?.displayName ?? null })), count);
    }
}
@Module({ controllers: [AuditController] })
export class AuditModule { }
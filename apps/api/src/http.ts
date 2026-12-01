import { applyDecorators, ArgumentsHost, Catch, ExceptionFilter, HttpException, Logger, SetMetadata } from '@nestjs/common';
import { ApiProperty, ApiPropertyOptional, ApiUnauthorizedResponse, ApiForbiddenResponse, ApiBadRequestResponse, ApiConflictResponse, ApiNotFoundResponse, ApiTooManyRequestsResponse, ApiInternalServerErrorResponse } from '@nestjs/swagger';
import { Prisma } from '@prisma/client';
import { Type } from 'class-transformer';
import { IsInt, Max, Min } from 'class-validator';
import type { Request, Response } from 'express';
import type { PermissionCode } from './registry';

export type Principal = { id: string; username: string; displayName: string; system: boolean; permissions: string[] };
export interface AdminRequest extends Request {
    requestId: string;
    actor?: Principal;
    session?: { hash: string; csrf: string };
}
export const PUBLIC = 'public';
export const ACCESS = 'access';
export const Public = () => SetMetadata(PUBLIC, true);
export const Access = (access: PermissionCode | 'system') => SetMetadata(ACCESS, access);

export function fail(status: number, code: string, message: string): never {
    throw new HttpException({ code, message }, status);
}

export class ErrorDto {
    @ApiProperty() code!: string;
    @ApiProperty() message!: string;
    @ApiProperty() requestId!: string;
}
export const StandardErrors = () => applyDecorators(
    ApiBadRequestResponse({ type: ErrorDto }), ApiUnauthorizedResponse({ type: ErrorDto }),
    ApiForbiddenResponse({ type: ErrorDto }), ApiNotFoundResponse({ type: ErrorDto }),
    ApiConflictResponse({ type: ErrorDto }), ApiTooManyRequestsResponse({ type: ErrorDto }), ApiInternalServerErrorResponse({ type: ErrorDto }),
);

@Catch()
export class ErrorFilter implements ExceptionFilter {
    private readonly logger = new Logger(ErrorFilter.name);
    catch(error: unknown, host: ArgumentsHost) {
        const ctx = host.switchToHttp();
        const requestId = ctx.getRequest<AdminRequest>().requestId;
        let status = 500, code = 'INTERNAL_ERROR', message = '服务暂时不可用';
        if (error instanceof HttpException) {
            status = error.getStatus();
            const body = error.getResponse();
            const details = typeof body === 'object' ? body as { code?: string; message?: string } : {};
            code = details.code ?? ({ 400: 'INVALID_INPUT', 404: 'NOT_FOUND', 413: 'BODY_TOO_LARGE', 415: 'UNSUPPORTED_MEDIA_TYPE' } as Record<number, string>)[status] ?? 'HTTP_ERROR';
            message = details.code && typeof details.message === 'string' ? details.message : ({ 400: '请求参数无效', 404: '资源不存在', 413: '请求内容过大', 415: '请求格式不受支持' } as Record<number, string>)[status] ?? message;
        } else if (error instanceof Error && error.name === 'MulterError') {
            if ((error as { code?: string }).code === 'LIMIT_FILE_SIZE') [status, code, message] = [413, 'FILE_TOO_LARGE', '文件大小超出上传限制'];
            else[status, code, message] = [400, 'INVALID_UPLOAD', '上传内容无效'];
        } else if (error instanceof Prisma.PrismaClientKnownRequestError) {
            if (error.code === 'P2002') [status, code, message] = [409, 'DUPLICATE', '该名称已存在'];
            if (error.code === 'P2003' || error.code === 'P2034') [status, code, message] = [409, 'CONFLICT', '数据已变更，请刷新后重试'];
            if (error.code === 'P2025') [status, code, message] = [404, 'NOT_FOUND', '资源不存在'];
        }
        if (status >= 500) this.logger.error(`requestId=${requestId} ${error instanceof Error ? error.name : 'UnknownError'}`);
        ctx.getResponse<Response>().status(status).json({ code, message, requestId });
    }
}

export class PageQuery {
    @ApiPropertyOptional({ type: Number, default: 1, minimum: 1, maximum: 100000 })
    @Type(() => Number) @IsInt() @Min(1) @Max(100000) page = 1;
    @ApiPropertyOptional({ type: Number, default: 20, minimum: 1, maximum: 100 })
    @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize = 20;
}
export class PageInfo {
    @ApiProperty() total!: number;
    @ApiProperty() page!: number;
    @ApiProperty() pageSize!: number;
}
export const windowOf = ({ page, pageSize }: PageQuery) => ({ skip: (page - 1) * pageSize, take: pageSize });
export const paged = <T>(query: PageQuery, items: T[], total: number) => ({ items, total, page: query.page, pageSize: query.pageSize });
import { Body, Controller, Delete, Get, HttpCode, Injectable, Module, Param, ParseUUIDPipe, Patch, Post, Query, Req, Res, StreamableFile, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBody, ApiConsumes, ApiCreatedResponse, ApiNoContentResponse, ApiOkResponse, ApiOperation, ApiProduces, ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Prisma } from '@prisma/client';
import { Transform } from 'class-transformer';
import { IsBoolean, IsIn, IsOptional, Length, Matches } from 'class-validator';
import { randomUUID } from 'node:crypto';
import { createReadStream, mkdirSync } from 'node:fs';
import { mkdir, rename, rm, stat } from 'node:fs/promises';
import { basename, extname, join } from 'node:path';
import sharp from 'sharp';
import type { Response } from 'express';
import { audit } from './audit';
import { maxUploadBytes, publicBaseUrl, uploadDir } from './config';
import { Db } from './db';
import { Access, AdminRequest, fail, PageInfo, PageQuery, Public, paged, StandardErrors, windowOf } from './http';

type Uploaded = { originalname: string; mimetype: string; size: number; filename: string; path: string };
const kinds = ['image', 'video', 'audio', 'document', 'archive', 'other'] as const;
type Kind = typeof kinds[number];
const inlineKinds: readonly Kind[] = ['image', 'video', 'audio'];
const thumbWidths = [160, 320, 640, 1024] as const;
const trim = ({ value }: { value: unknown }) => typeof value === 'string' ? value.trim() : value;

class FileQuery extends PageQuery {
    @ApiPropertyOptional({ type: String }) @IsOptional() @Transform(trim) @Length(0, 80) @Matches(/^[^\p{Cc}]*$/u) search?: string;
    @ApiPropertyOptional({ enum: kinds }) @IsOptional() @IsIn(kinds) kind?: Kind;
    @ApiPropertyOptional({ enum: ['public', 'private'] }) @IsOptional() @IsIn(['public', 'private']) visibility?: 'public' | 'private';
}
class PublicFileQuery extends PageQuery {
    @ApiPropertyOptional({ enum: kinds }) @IsOptional() @IsIn(kinds) kind?: Kind;
    @ApiPropertyOptional({ type: String }) @IsOptional() @Transform(trim) @Length(0, 80) @Matches(/^[^\p{Cc}]*$/u) search?: string;
}
class FileUpdate {
    @ApiProperty() @IsBoolean() public!: boolean;
}
class FileItem {
    @ApiProperty() id!: string;
    @ApiProperty() name!: string;
    @ApiProperty({ enum: kinds }) kind!: Kind;
    @ApiProperty() mimeType!: string;
    @ApiProperty() size!: number;
    @ApiProperty({ type: Number, nullable: true }) width!: number | null;
    @ApiProperty({ type: Number, nullable: true }) height!: number | null;
    @ApiProperty() public!: boolean;
    @ApiProperty({ type: String, nullable: true }) uploaderId!: string | null;
    @ApiProperty({ type: String, nullable: true }) uploaderName!: string | null;
    @ApiProperty({ type: String, format: 'date-time' }) createdAt!: Date;
}
class FilePage extends PageInfo { @ApiProperty({ type: [FileItem] }) items!: FileItem[]; }
class PublicFileItem {
    @ApiProperty() id!: string;
    @ApiProperty() name!: string;
    @ApiProperty({ enum: kinds }) kind!: Kind;
    @ApiProperty() mimeType!: string;
    @ApiProperty() size!: number;
    @ApiProperty({ type: Number, nullable: true }) width!: number | null;
    @ApiProperty({ type: Number, nullable: true }) height!: number | null;
    @ApiProperty({ type: String, format: 'date-time' }) createdAt!: Date;
    @ApiProperty() url!: string;
    @ApiProperty({ type: String, nullable: true }) thumbnailUrl!: string | null;
}
class PublicFilePage extends PageInfo { @ApiProperty({ type: [PublicFileItem] }) items!: PublicFileItem[]; }

const fileSelect = {
    id: true, name: true, storageKey: true, kind: true, mimeType: true, size: true, width: true, height: true, public: true,
    uploaderId: true, createdAt: true, uploader: { select: { displayName: true } },
} satisfies Prisma.FileAssetSelect;
type FileRow = Prisma.FileAssetGetPayload<{ select: typeof fileSelect }>;
const present = (row: FileRow): FileItem => {
    const { storageKey, uploader, kind, ...rest } = row;
    return { ...rest, kind: kind as Kind, uploaderName: uploader?.displayName ?? null };
};
const localPath = (storageKey: string) => join(uploadDir(), basename(storageKey));
// 数据隔离：系统管理员可见全部文件，其余用户仅能访问自己上传的文件（访问他人文件统一按 404 处理，避免暴露存在性）
const ownedBy = (actor?: AdminRequest['actor']): Prisma.FileAssetWhereInput => actor?.system ? {} : { uploaderId: actor?.id ?? '' };
const safeName = (value: string) => Array.from(value.replace(/[\\/:*?"<>|\p{Cc}]/gu, ' ').replace(/\s+/g, ' ').trim()).slice(0, 180).join('') || '未命名文件';
const safeMime = (value: string) => /^[\w.+-]{1,60}\/[\w.+-]{1,60}$/.test(value) ? value : 'application/octet-stream';
const disposition = (kind: Kind, name: string) => {
    const encoded = encodeURIComponent(name).replace(/['()*]/g, char => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
    const fallback = name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
    return `${inlineKinds.includes(kind) ? 'inline' : 'attachment'}; filename="${fallback}"; filename*=UTF-8''${encoded}`;
};

const kindOf = (mimeType: string, name: string): Kind => {
    const mime = mimeType.toLowerCase();
    if (mime.startsWith('image/')) return 'image';
    if (mime.startsWith('video/')) return 'video';
    if (mime.startsWith('audio/')) return 'audio';
    if (mime.startsWith('text/')) return 'document';
    if (/^application\/(pdf|rtf|json|xml|sql|epub\+zip|msword|vnd\.(ms-|openxmlformats-officedocument\.|oasis\.opendocument\.))/.test(mime)) return 'document';
    if (/^application\/(zip|x-zip-compressed|x-rar-compressed|vnd\.rar|x-7z-compressed|x-tar|x-gzip|x-bzip2|x-xz|x-zstd|gzip)/.test(mime)) return 'archive';
    const ext = extname(name).toLowerCase();
    if (['.zip', '.rar', '.7z', '.tar', '.gz', '.tgz', '.bz2', '.xz', '.zst'].includes(ext)) return 'archive';
    if (['.png', '.jpg', '.jpeg', '.gif', '.webp', '.avif', '.bmp', '.svg', '.ico', '.tif', '.tiff'].includes(ext)) return 'image';
    if (['.mp4', '.webm', '.mov', '.mkv', '.avi', '.m4v'].includes(ext)) return 'video';
    if (['.mp3', '.wav', '.ogg', '.flac', '.m4a', '.aac'].includes(ext)) return 'audio';
    if (['.pdf', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx', '.md', '.txt', '.csv', '.json', '.xml', '.rtf', '.epub'].includes(ext)) return 'document';
    return 'other';
};
async function imageSize(path: string) {
    try {
        const { width, height, orientation } = await sharp(path).metadata();
        if (!width || !height) return { width: null, height: null };
        return orientation && orientation >= 5 ? { width: height, height: width } : { width, height };
    } catch { return { width: null, height: null }; }
}
async function thumbnailPath(source: string, id: string, width: number) {
    const dir = join(uploadDir(), 'thumbs', id);
    const target = join(dir, `${width}.webp`);
    if (await stat(target).then(info => info.isFile()).catch(() => false)) return target;
    await mkdir(dir, { recursive: true });
    const temp = join(dir, `${width}-${randomUUID()}.tmp`);
    try {
        await sharp(source).rotate().resize({ width, fit: 'inside', withoutEnlargement: true }).webp({ quality: 82 }).toFile(temp);
        await rename(temp, target);
        return target;
    } catch (error) {
        await rm(temp, { force: true }).catch(() => undefined);
        throw error;
    }
}

const uploadOptions = {
    defParamCharset: 'utf8',
    limits: { fileSize: maxUploadBytes, files: 1 },
    dest: (_req: unknown, _file: unknown, callback: (error: Error | null, destination: string) => void) => {
        const dir = uploadDir();
        try { mkdirSync(dir, { recursive: true }); callback(null, dir); }
        catch (error) { callback(error as Error, ''); }
    },
};

@Injectable()
class FileService {
    constructor(private readonly db: Db) { }
    async list(req: AdminRequest, query: FileQuery) {
        const search = query.search?.replace(/[\\%_]/g, '\\$&');
        const where: Prisma.FileAssetWhereInput = {
            ...ownedBy(req.actor),
            kind: query.kind,
            public: query.visibility ? query.visibility === 'public' : undefined,
            ...(search ? { name: { contains: search, mode: 'insensitive' } } : {}),
        };
        const [rows, total] = await this.db.$transaction([
            this.db.fileAsset.findMany({ where, select: fileSelect, ...windowOf(query), orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] }),
            this.db.fileAsset.count({ where }),
        ], { isolationLevel: 'RepeatableRead' });
        return paged(query, rows.map(present), total);
    }
    async publicList(req: AdminRequest, query: PublicFileQuery) {
        const search = query.search?.replace(/[\\%_]/g, '\\$&');
        const where: Prisma.FileAssetWhereInput = {
            public: true,
            kind: query.kind,
            ...(search ? { name: { contains: search, mode: 'insensitive' } } : {}),
        };
        const [rows, total] = await this.db.$transaction([
            this.db.fileAsset.findMany({ where, select: fileSelect, ...windowOf(query), orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] }),
            this.db.fileAsset.count({ where }),
        ], { isolationLevel: 'RepeatableRead' });
        const base = publicBaseUrl(req);
        return paged(query, rows.map(row => {
            const kind = row.kind as Kind;
            return {
                id: row.id, name: row.name, kind, mimeType: row.mimeType, size: row.size, width: row.width, height: row.height, createdAt: row.createdAt,
                url: `${base}/api/v1/public/files/${row.id}/content`,
                thumbnailUrl: kind === 'image' ? `${base}/api/v1/public/files/${row.id}/thumbnail` : null,
            };
        }), total);
    }
    async create(req: AdminRequest, file: Uploaded) {
        try {
            const mimeType = safeMime(file.mimetype);
            const kind = kindOf(mimeType, file.originalname);
            const { width, height } = kind === 'image' ? await imageSize(file.path) : { width: null, height: null };
            return await this.db.atomic(async tx => {
                const row = await tx.fileAsset.create({
                    data: { name: safeName(file.originalname), storageKey: basename(file.filename), kind, mimeType, size: file.size, width, height, uploaderId: req.actor?.id ?? null },
                    select: fileSelect,
                });
                await audit(tx, req, 'file.upload', row.id);
                return present(row);
            });
        } catch (error) {
            await rm(file.path, { force: true }).catch(() => undefined);
            throw error;
        }
    }
    setPublic(req: AdminRequest, id: string, value: boolean) {
        return this.db.atomic(async tx => {
            if (!await tx.fileAsset.findFirst({ where: { id, ...ownedBy(req.actor) }, select: { id: true } })) fail(404, 'NOT_FOUND', '文件不存在');
            const row = await tx.fileAsset.update({ where: { id }, data: { public: value }, select: fileSelect });
            await audit(tx, req, 'file.update', id);
            return present(row);
        });
    }
    async locate(id: string, actor?: AdminRequest['actor'], publicOnly = false) {
        const row = await this.db.fileAsset.findUnique({ where: { id }, select: { name: true, mimeType: true, storageKey: true, kind: true, public: true, uploaderId: true } });
        const denied = publicOnly ? !row?.public : !actor?.system && row?.uploaderId !== actor?.id;
        if (!row || denied) fail(404, 'NOT_FOUND', '文件不存在');
        const path = localPath(row.storageKey);
        try {
            const info = await stat(path);
            if (!info.isFile()) fail(404, 'NOT_FOUND', '文件内容已丢失');
            return { name: row.name, mimeType: row.mimeType, kind: row.kind as Kind, path, size: info.size };
        } catch {
            fail(404, 'NOT_FOUND', '文件内容已丢失');
        }
    }
    async thumbnail(id: string, width: number, actor?: AdminRequest['actor'], publicOnly = false) {
        const file = await this.locate(id, actor, publicOnly);
        if (file.kind !== 'image') fail(404, 'NOT_FOUND', '该文件不支持缩略图');
        try {
            const path = await thumbnailPath(file.path, id, width);
            return { path, size: (await stat(path)).size };
        } catch {
            fail(422, 'THUMBNAIL_UNAVAILABLE', '无法为该文件生成缩略图');
        }
    }
    async remove(req: AdminRequest, id: string) {
        const row = await this.db.atomic(async tx => {
            const item = await tx.fileAsset.findFirst({ where: { id, ...ownedBy(req.actor) }, select: { storageKey: true } });
            if (!item) fail(404, 'NOT_FOUND', '文件不存在');
            await tx.fileAsset.delete({ where: { id } });
            await audit(tx, req, 'file.delete', id);
            return item;
        });
        await rm(localPath(row.storageKey), { force: true }).catch(() => undefined);
        await rm(join(uploadDir(), 'thumbs', id), { recursive: true, force: true }).catch(() => undefined);
    }
}

@Controller('files') @StandardErrors()
class FileController {
    constructor(private readonly service: FileService) { }
    @Get() @Access('file:read') @ApiOperation({ operationId: 'listFiles', summary: '文件列表（系统管理员可见全部，其他用户仅本人上传）' }) @ApiOkResponse({ type: FilePage })
    list(@Req() req: AdminRequest, @Query() query: FileQuery) { return this.service.list(req, query); }

    @Post() @Access('file:upload') @UseInterceptors(FileInterceptor('file', uploadOptions))
    @ApiConsumes('multipart/form-data')
    @ApiBody({ schema: { type: 'object', required: ['file'], properties: { file: { type: 'string', format: 'binary' } } } })
    @ApiOperation({ operationId: 'uploadFile' }) @ApiCreatedResponse({ type: FileItem })
    upload(@Req() req: AdminRequest, @UploadedFile() file?: Uploaded) {
        if (!file?.path) fail(400, 'FILE_REQUIRED', '请选择要上传的文件');
        return this.service.create(req, file);
    }

    @Patch(':id') @Access('file:update') @ApiOperation({ operationId: 'updateFile' }) @ApiOkResponse({ type: FileItem })
    update(@Req() req: AdminRequest, @Param('id', ParseUUIDPipe) id: string, @Body() dto: FileUpdate) { return this.service.setPublic(req, id, dto.public); }

    @Get(':id/content') @Access('file:read') @ApiOperation({ operationId: 'downloadFile' })
    @ApiProduces('application/octet-stream') @ApiOkResponse({ description: '文件二进制内容，以附件形式下载' })
    async download(@Req() req: AdminRequest, @Param('id', ParseUUIDPipe) id: string) {
        const file = await this.service.locate(id, req.actor);
        return new StreamableFile(createReadStream(file.path), { type: file.mimeType, disposition: disposition(file.kind, file.name), length: file.size });
    }

    @Get(':id/thumbnail') @Access('file:read') @ApiOperation({ operationId: 'getFileThumbnail' })
    @ApiProduces('image/webp') @ApiOkResponse({ description: '按宽度裁切的 WebP 缩略图' })
    async thumbnail(@Req() req: AdminRequest, @Param('id', ParseUUIDPipe) id: string, @Query('width') width?: string) {
        const file = await this.service.thumbnail(id, thumbWidth(width), req.actor);
        return new StreamableFile(createReadStream(file.path), { type: 'image/webp', disposition: 'inline', length: file.size });
    }

    @Delete(':id') @Access('file:delete') @HttpCode(204) @ApiOperation({ operationId: 'deleteFile' }) @ApiNoContentResponse()
    async remove(@Req() req: AdminRequest, @Param('id', ParseUUIDPipe) id: string) { await this.service.remove(req, id); }
}

@Controller('public/files')
class PublicFileController {
    constructor(private readonly service: FileService) { }
    @Get() @Public() @ApiOperation({ operationId: 'listPublicFiles' }) @ApiOkResponse({ type: PublicFilePage })
    list(@Req() req: AdminRequest, @Query() query: PublicFileQuery) { return this.service.publicList(req, query); }

    @Get(':id/content') @Public() @ApiOperation({ operationId: 'getPublicFile' })
    @ApiProduces('application/octet-stream') @ApiOkResponse({ description: '公开文件内容' })
    async content(@Param('id', ParseUUIDPipe) id: string, @Res({ passthrough: true }) res: Response) {
        const file = await this.service.locate(id, undefined, true);
        res.setHeader('Cache-Control', 'public, max-age=3600');
        res.setHeader('Content-Security-Policy', 'sandbox');
        return new StreamableFile(createReadStream(file.path), { type: file.mimeType, disposition: disposition(file.kind, file.name), length: file.size });
    }

    @Get(':id/thumbnail') @Public() @ApiOperation({ operationId: 'getPublicFileThumbnail' })
    @ApiProduces('image/webp') @ApiOkResponse({ description: '公开图片的 WebP 缩略图' })
    async thumbnail(@Param('id', ParseUUIDPipe) id: string, @Res({ passthrough: true }) res: Response, @Query('width') width?: string) {
        const file = await this.service.thumbnail(id, thumbWidth(width), undefined, true);
        res.setHeader('Cache-Control', 'public, max-age=86400');
        return new StreamableFile(createReadStream(file.path), { type: 'image/webp', disposition: 'inline', length: file.size });
    }
}

const thumbWidth = (value?: string) => {
    const width = Number(value);
    return thumbWidths.find(item => item === width) ?? 320;
};

@Module({ controllers: [FileController, PublicFileController], providers: [FileService] })
export class FileModule { }

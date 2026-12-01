import { Body, Controller, Delete, Get, HttpCode, Injectable, Module, Param, ParseUUIDPipe, Post, Put, Query, Req, Res } from '@nestjs/common';
import { ApiCreatedResponse, ApiNoContentResponse, ApiOkResponse, ApiOperation, ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Prisma } from '@prisma/client';
import { Transform } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsOptional, IsString, IsUUID, Length, Matches } from 'class-validator';
import { randomUUID } from 'node:crypto';
import type { Response } from 'express';
import { audit } from './audit';
import { publicBaseUrl } from './config';
import { Db } from './db';
import { Access, AdminRequest, fail, PageInfo, PageQuery, Public, paged, StandardErrors, windowOf } from './http';

const categories = ['tech', 'life', 'tutorial', 'reading', 'other'] as const;
type Category = typeof categories[number];
const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const trim = ({ value }: { value: unknown }) => typeof value === 'string' ? value.trim() : value;
const trimTags = ({ value }: { value: unknown }) => Array.isArray(value)
    ? [...new Set(value.map(item => String(item).trim()).filter(Boolean))].slice(0, 8)
    : value;

class PostQuery extends PageQuery {
    @ApiPropertyOptional({ type: String }) @IsOptional() @Transform(trim) @Length(0, 80) @Matches(/^[^\p{Cc}]*$/u) search?: string;
    @ApiPropertyOptional({ enum: categories }) @IsOptional() @IsIn(categories) category?: Category;
    @ApiPropertyOptional({ enum: ['draft', 'published'] }) @IsOptional() @IsIn(['draft', 'published']) status?: 'draft' | 'published';
}
class PublicPostQuery extends PageQuery {
    @ApiPropertyOptional({ enum: categories }) @IsOptional() @IsIn(categories) category?: Category;
    @ApiPropertyOptional({ type: String }) @IsOptional() @Transform(trim) @Length(1, 24) tag?: string;
}
class PostSave {
    @ApiProperty({ maxLength: 160 }) @Transform(trim) @IsString() @Length(1, 160) @Matches(/^[^\p{Cc}]+$/u) title!: string;
    @ApiPropertyOptional({ description: 'URL 标识，仅小写字母、数字与连字符；留空自动生成' }) @IsOptional() @Transform(trim) @Length(1, 120) @Matches(slugPattern) slug?: string;
    @ApiProperty({ maxLength: 300, description: '摘要，用于列表与 SEO 描述' }) @Transform(trim) @IsString() @Length(1, 300) @Matches(/^[^\p{Cc}]+$/u) summary!: string;
    @ApiProperty({ maxLength: 200000, description: 'Markdown 正文' }) @IsString() @Length(1, 200000) content!: string;
    @ApiProperty({ enum: categories }) @IsIn(categories) category!: Category;
    @ApiPropertyOptional({ type: [String], maxItems: 8 }) @IsOptional() @Transform(trimTags) @IsArray() @ArrayMaxSize(8) @IsString({ each: true }) @Length(1, 24, { each: true }) tags?: string[];
    @ApiPropertyOptional({ type: String, nullable: true, description: '封面文件 id，须为已公开的图片' }) @IsOptional() @IsUUID('4') coverId?: string | null;
    @ApiProperty() @IsBoolean() published!: boolean;
    @ApiProperty() @IsBoolean() pinned!: boolean;
}
class PostItem {
    @ApiProperty() id!: string;
    @ApiProperty() title!: string;
    @ApiProperty() slug!: string;
    @ApiProperty() summary!: string;
    @ApiProperty({ enum: categories }) category!: Category;
    @ApiProperty({ type: [String] }) tags!: string[];
    @ApiProperty({ type: String, nullable: true }) coverId!: string | null;
    @ApiProperty({ type: String, nullable: true }) coverUrl!: string | null;
    @ApiProperty() pinned!: boolean;
    @ApiProperty() published!: boolean;
    @ApiProperty({ type: String, format: 'date-time', nullable: true }) publishedAt!: Date | null;
    @ApiProperty({ type: String, nullable: true }) authorName!: string | null;
    @ApiProperty({ type: String, format: 'date-time' }) createdAt!: Date;
    @ApiProperty({ type: String, format: 'date-time' }) updatedAt!: Date;
}
class PostDetail extends PostItem { @ApiProperty() content!: string; }
class PostPage extends PageInfo { @ApiProperty({ type: [PostItem] }) items!: PostItem[]; }
class PublicPostItem {
    @ApiProperty() id!: string;
    @ApiProperty() title!: string;
    @ApiProperty() slug!: string;
    @ApiProperty() summary!: string;
    @ApiProperty({ enum: categories }) category!: Category;
    @ApiProperty({ type: [String] }) tags!: string[];
    @ApiProperty({ type: String, nullable: true }) coverUrl!: string | null;
    @ApiProperty() pinned!: boolean;
    @ApiProperty({ type: String, format: 'date-time', nullable: true }) publishedAt!: Date | null;
    @ApiProperty({ type: String, format: 'date-time' }) updatedAt!: Date;
    @ApiProperty({ type: String, nullable: true }) authorName!: string | null;
    @ApiProperty() url!: string;
}
class PublicPostDetail extends PublicPostItem { @ApiProperty() content!: string; }
class PublicPostPage extends PageInfo { @ApiProperty({ type: [PublicPostItem] }) items!: PublicPostItem[]; }

const postBase = {
    id: true, title: true, slug: true, summary: true, category: true, tags: true, coverId: true,
    published: true, publishedAt: true, pinned: true, createdAt: true, updatedAt: true,
    author: { select: { displayName: true } }, cover: { select: { id: true, public: true } },
} satisfies Prisma.PostSelect;
const postDetailSelect = { ...postBase, content: true } satisfies Prisma.PostSelect;
type PostRow = Prisma.PostGetPayload<{ select: typeof postBase }>;
type PostDetailRow = Prisma.PostGetPayload<{ select: typeof postDetailSelect }>;
// 管理端封面用相对地址（后台与 API 同源），公开接口拼上请求来源，保证外部站点拿到绝对地址
const coverUrlOf = (cover: { id: string; public: boolean } | null, base = '') => cover?.public ? `${base}/api/v1/public/files/${cover.id}/content` : null;
const present = (row: PostRow | PostDetailRow): PostItem => ({
    id: row.id, title: row.title, slug: row.slug, summary: row.summary, category: row.category as Category, tags: row.tags,
    coverId: row.coverId, coverUrl: coverUrlOf(row.cover), pinned: row.pinned, published: row.published, publishedAt: row.publishedAt,
    authorName: row.author?.displayName ?? null, createdAt: row.createdAt, updatedAt: row.updatedAt,
});
const presentDetail = (row: PostDetailRow): PostDetail => ({ ...present(row), content: row.content });
const publicPresent = (base: string, row: PostRow, withContent = false) => ({
    id: row.id, title: row.title, slug: row.slug, summary: row.summary, category: row.category as Category, tags: row.tags,
    coverUrl: coverUrlOf(row.cover, base), pinned: row.pinned, publishedAt: row.publishedAt, updatedAt: row.updatedAt,
    authorName: row.author?.displayName ?? null, url: `${base}/api/v1/public/posts/${row.slug}`,
    ...(withContent ? { content: (row as PostDetailRow).content } : {}),
});
const slugify = (value?: string) => value?.trim() || `p-${randomUUID().slice(0, 8)}`;
// 数据隔离：系统管理员可管理全部文章，其余用户仅能读写自己创建的文章（他人文章统一按 404 处理，避免暴露存在性）
const ownedBy = (actor?: AdminRequest['actor']): Prisma.PostWhereInput => actor?.system ? {} : { authorId: actor?.id ?? '' };

@Injectable()
class PostService {
    constructor(private readonly db: Db) { }
    async list(req: AdminRequest, query: PostQuery) {
        const search = query.search?.replace(/[\\%_]/g, '\\$&');
        const where: Prisma.PostWhereInput = {
            ...ownedBy(req.actor),
            category: query.category,
            published: query.status ? query.status === 'published' : undefined,
            ...(search ? { OR: [{ title: { contains: search, mode: 'insensitive' } }, { summary: { contains: search, mode: 'insensitive' } }] } : {}),
        };
        const [rows, total] = await this.db.$transaction([
            this.db.post.findMany({ where, select: postBase, ...windowOf(query), orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }] }),
            this.db.post.count({ where }),
        ], { isolationLevel: 'RepeatableRead' });
        return paged(query, rows.map(present), total);
    }
    async detail(req: AdminRequest, id: string) {
        const row = await this.db.post.findFirst({ where: { id, ...ownedBy(req.actor) }, select: postDetailSelect });
        if (!row) fail(404, 'NOT_FOUND', '文章不存在');
        return presentDetail(row);
    }
    create(req: AdminRequest, dto: PostSave) {
        return this.db.atomic(async tx => {
            const slug = slugify(dto.slug);
            await this.checkSlug(tx, slug);
            await this.checkCover(tx, dto.coverId);
            const row = await tx.post.create({
                data: {
                    title: dto.title, slug, summary: dto.summary, content: dto.content, category: dto.category, tags: dto.tags ?? [],
                    coverId: dto.coverId ?? null, pinned: dto.pinned, published: dto.published, publishedAt: dto.published ? new Date() : null,
                    authorId: req.actor?.id ?? null,
                },
                select: postDetailSelect,
            });
            await audit(tx, req, 'post.create', row.id);
            return presentDetail(row);
        });
    }
    update(req: AdminRequest, id: string, dto: PostSave) {
        return this.db.atomic(async tx => {
            const existing = await tx.post.findFirst({ where: { id, ...ownedBy(req.actor) }, select: { slug: true, published: true, publishedAt: true } });
            if (!existing) fail(404, 'NOT_FOUND', '文章不存在');
            const slug = dto.slug ? dto.slug : existing.slug;
            if (slug !== existing.slug) await this.checkSlug(tx, slug);
            await this.checkCover(tx, dto.coverId);
            const row = await tx.post.update({
                where: { id },
                data: {
                    title: dto.title, slug, summary: dto.summary, content: dto.content, category: dto.category, tags: dto.tags ?? [],
                    coverId: dto.coverId ?? null, pinned: dto.pinned, published: dto.published,
                    publishedAt: dto.published ? (existing.publishedAt ?? new Date()) : null,
                },
                select: postDetailSelect,
            });
            await audit(tx, req, 'post.update', id);
            return presentDetail(row);
        });
    }
    async remove(req: AdminRequest, id: string) {
        await this.db.atomic(async tx => {
            const row = await tx.post.findFirst({ where: { id, ...ownedBy(req.actor) }, select: { id: true } });
            if (!row) fail(404, 'NOT_FOUND', '文章不存在');
            await tx.post.delete({ where: { id } });
            await audit(tx, req, 'post.delete', id);
        });
    }
    async publicList(req: AdminRequest, query: PublicPostQuery) {
        const where: Prisma.PostWhereInput = { published: true, category: query.category, ...(query.tag ? { tags: { has: query.tag } } : {}) };
        const [rows, total] = await this.db.$transaction([
            this.db.post.findMany({ where, select: postBase, ...windowOf(query), orderBy: [{ pinned: 'desc' }, { publishedAt: 'desc' }, { id: 'desc' }] }),
            this.db.post.count({ where }),
        ], { isolationLevel: 'RepeatableRead' });
        const base = publicBaseUrl(req);
        return paged(query, rows.map(row => publicPresent(base, row)), total);
    }
    async publicDetail(req: AdminRequest, slug: string) {
        if (!slugPattern.test(slug)) fail(404, 'NOT_FOUND', '文章不存在或未发布');
        const row = await this.db.post.findFirst({ where: { slug, published: true }, select: postDetailSelect });
        if (!row) fail(404, 'NOT_FOUND', '文章不存在或未发布');
        return publicPresent(publicBaseUrl(req), row, true) as PublicPostDetail;
    }
    private async checkSlug(tx: Prisma.TransactionClient, slug: string) {
        if (await tx.post.findUnique({ where: { slug }, select: { id: true } })) fail(409, 'SLUG_TAKEN', '该文章路径已被使用，请更换 slug');
    }
    private async checkCover(tx: Prisma.TransactionClient, coverId?: string | null) {
        if (!coverId) return;
        const cover = await tx.fileAsset.findUnique({ where: { id: coverId }, select: { kind: true, public: true } });
        if (!cover) fail(400, 'COVER_NOT_FOUND', '封面文件不存在');
        if (cover.kind !== 'image') fail(400, 'COVER_INVALID', '封面必须选择图片文件');
        if (!cover.public) fail(400, 'COVER_NOT_PUBLIC', '封面图片需先在文件管理中设为公开');
    }
}

@Controller('posts') @StandardErrors()
class PostController {
    constructor(private readonly service: PostService) { }
    @Get() @Access('post:read') @ApiOperation({ operationId: 'listPosts', summary: '文章列表（系统管理员可见全部，其他用户仅本人创建）' }) @ApiOkResponse({ type: PostPage })
    list(@Req() req: AdminRequest, @Query() query: PostQuery) { return this.service.list(req, query); }

    @Get(':id') @Access('post:read') @ApiOperation({ operationId: 'getPost' }) @ApiOkResponse({ type: PostDetail })
    detail(@Req() req: AdminRequest, @Param('id', ParseUUIDPipe) id: string) { return this.service.detail(req, id); }

    @Post() @Access('post:create') @ApiOperation({ operationId: 'createPost' }) @ApiCreatedResponse({ type: PostDetail })
    create(@Req() req: AdminRequest, @Body() dto: PostSave) { return this.service.create(req, dto); }

    @Put(':id') @Access('post:update') @ApiOperation({ operationId: 'updatePost' }) @ApiOkResponse({ type: PostDetail })
    update(@Req() req: AdminRequest, @Param('id', ParseUUIDPipe) id: string, @Body() dto: PostSave) { return this.service.update(req, id, dto); }

    @Delete(':id') @Access('post:delete') @HttpCode(204) @ApiOperation({ operationId: 'deletePost' }) @ApiNoContentResponse()
    async remove(@Req() req: AdminRequest, @Param('id', ParseUUIDPipe) id: string) { await this.service.remove(req, id); }
}

@Controller('public/posts')
class PublicPostController {
    constructor(private readonly service: PostService) { }
    @Get() @Public() @ApiOperation({ operationId: 'listPublicPosts' }) @ApiOkResponse({ type: PublicPostPage })
    async list(@Req() req: AdminRequest, @Query() query: PublicPostQuery, @Res({ passthrough: true }) res: Response) {
        res.setHeader('Cache-Control', 'public, max-age=60');
        return this.service.publicList(req, query);
    }

    @Get(':slug') @Public() @ApiOperation({ operationId: 'getPublicPost' }) @ApiOkResponse({ type: PublicPostDetail })
    async detail(@Req() req: AdminRequest, @Param('slug') slug: string, @Res({ passthrough: true }) res: Response) {
        res.setHeader('Cache-Control', 'public, max-age=300');
        return this.service.publicDetail(req, slug);
    }
}

@Module({ controllers: [PostController, PublicPostController], providers: [PostService] })
export class PostModule { }

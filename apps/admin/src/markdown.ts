import DOMPurify from 'dompurify';
import { marked } from 'marked';

// 后台预览与个人网站的渲染口径保持一致：GFM 语法，渲染结果先清洗再交给 v-html，避免正文里的 HTML 变成 XSS
export function renderMarkdown(source: string): string {
    const html = marked.parse(source, { async: false, gfm: true, breaks: true }) as string;
    return DOMPurify.sanitize(html, { USE_PROFILES: { html: true } });
}

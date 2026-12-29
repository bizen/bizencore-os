import type { Element, Root } from 'hast';
import { ArrowUpRight, FileSpreadsheet, FileText, Image, Link2, Presentation } from 'lucide-react';
import type { ReactNode } from 'react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

function markResources() {
  return function walk(parent: Root | Element) {
    parent.children.forEach((node, i, siblings) => {
      if (node.type !== 'element') return;
      if (parent.type === 'element' && (parent.tagName === 'p' || parent.tagName === 'li') &&
        (node.tagName === 'a' || node.tagName === 'img')) {
        const before = siblings[i - 1];
        const after = siblings[i + 1];
        const startsLine = !before || (before.type === 'text' && /\n[ \t]*$/.test(before.value));
        const endsLine = !after || (after.type === 'text' && /^[ \t]*\n/.test(after.value)) ||
          (after.type === 'element' && after.tagName === 'br');
        if (startsLine && endsLine) node.properties.className = ['resource'];
      } else {
        walk(node);
      }
    });
  };
}

function webUrl(href?: string) {
  if (!href || !/^https?:\/\//i.test(href)) return;
  try {
    const url = new URL(href);
    if (!url.username && !url.password) return url;
  } catch { return; }
}

function resourceType({ hostname, pathname }: URL, image: boolean) {
  const path = pathname.toLowerCase();
  if (hostname === 'docs.google.com') {
    if (path.startsWith('/spreadsheets/')) return [FileSpreadsheet, 'Google スプレッドシート'] as const;
    if (path.startsWith('/document/')) return [FileText, 'Google ドキュメント'] as const;
    if (path.startsWith('/presentation/')) return [Presentation, 'Google スライド'] as const;
  }
  if (/\.(xlsx?|csv|tsv|ods)$/.test(path)) return [FileSpreadsheet, 'スプレッドシート'] as const;
  if (/\.(pptx?|odp)$/.test(path)) return [Presentation, 'スライド'] as const;
  if (path.endsWith('.pdf')) return [FileText, 'PDF'] as const;
  if (/\.(docx?|txt|md|odt)$/.test(path)) return [FileText, 'ドキュメント'] as const;
  if (image || /\.(png|jpe?g|webp|gif|heic|svg)$/.test(path)) return [Image, '画像'] as const;
  return [Link2, 'リンクを開く'] as const;
}

function Resource({ url, children, image = false }: { url: URL; children: ReactNode; image?: boolean }) {
  const [Icon, kind] = resourceType(url, image);
  const bare = !children || (typeof children === 'string' && /^(https?:\/\/|www\.)/i.test(children));
  return <a className="document-resource" href={url.href} target="_blank" rel="noopener noreferrer">
    <Icon size={22} strokeWidth={1.7} aria-hidden />
    <span><span>{bare ? kind : children}</span><small>{url.hostname}</small></span>
    <ArrowUpRight size={17} aria-hidden />
  </a>;
}

export default function DocumentMarkdown({ text, resources }: { text: string; resources?: boolean }) {
  return <Markdown remarkPlugins={[remarkGfm]} rehypePlugins={resources ? [markResources] : []} skipHtml components={{
    a: ({ href, className, children }) => {
      const url = webUrl(href);
      if (!url) return <span>{children}</span>;
      if (className === 'resource') return <Resource url={url}>{children}</Resource>;
      return <a href={href} target="_blank" rel="noopener noreferrer">{children}</a>;
    },
    // Do not send private document reads to external image/tracking servers.
    img: ({ alt, src, className }) => {
      const url = className === 'resource' && typeof src === 'string' && webUrl(src);
      return url ? <Resource url={url} image>{alt}</Resource> : <span className="context-document-image">{alt || '画像'}</span>;
    },
  }}>{text}</Markdown>;
}

export type ReplyResource = { title: string; url: string };
export type ReplyExtras = { choices?: string[]; resources?: ReplyResource[] };

export function resourceUrl(href: string) {
  if (!/^https?:\/\//i.test(href)) return;
  try {
    const url = new URL(href);
    if (!url.username && !url.password) return url;
  } catch { return; }
}

export function parseReplyExtras(kind: string, choices: unknown, resources: unknown): ReplyExtras | null {
  const extras: ReplyExtras = {};
  if (choices !== undefined) {
    if (kind !== 'question' || !Array.isArray(choices) || choices.length > 8) return null;
    const answers = new Set<string>();
    for (const choice of choices) {
      if (typeof choice !== 'string' || !choice.trim() || choice.trim().length > 120) return null;
      answers.add(choice.trim());
    }
    if (answers.size) extras.choices = [...answers];
  }
  if (resources !== undefined) {
    if ((kind !== 'question' && kind !== 'result') || !Array.isArray(resources) || resources.length > 10) return null;
    const byUrl = new Map<string, ReplyResource>();
    for (const resource of resources) {
      if (!resource || typeof resource !== 'object') return null;
      const { title, url } = resource;
      if (typeof title !== 'string' || !title.trim() || title.trim().length > 120 ||
          typeof url !== 'string' || url.trim().length > 2048) return null;
      const parsed = resourceUrl(url.trim());
      if (!parsed) return null;
      if (!byUrl.has(parsed.href)) byUrl.set(parsed.href, { title: title.trim(), url: url.trim() });
    }
    if (byUrl.size) extras.resources = [...byUrl.values()];
  }
  return extras;
}

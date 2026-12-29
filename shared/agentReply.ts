export type ReplyResource = { title: string; url: string };
export type PlanStep = { text: string; owner: 'human' | 'ai'; ready: boolean };
export type ReplyExtras = { steps?: PlanStep[]; choices?: string[]; resources?: ReplyResource[] };

export function resourceUrl(href: string) {
  if (!/^https?:\/\//i.test(href)) return;
  try {
    const url = new URL(href);
    if (!url.username && !url.password) return url;
  } catch { return; }
}

export function parseSteps(value: unknown): PlanStep[] | null {
  if (!Array.isArray(value) || !value.length || value.length > 10) return null;
  const steps: PlanStep[] = [];
  const titles = new Set<string>();
  for (const entry of value) {
    if (!entry || typeof entry !== 'object') return null;
    const { text, owner, ready } = entry;
    if (typeof text !== 'string' || !text.trim() || text.trim().length > 300 ||
        (owner !== 'human' && owner !== 'ai') || typeof ready !== 'boolean' || (ready && owner !== 'ai')) return null;
    const title = text.trim();
    if (titles.has(title)) return null;
    titles.add(title);
    steps.push({ text: title, owner, ready });
  }
  return steps;
}

export function parseReplyExtras(kind: string, choices: unknown, resources: unknown, steps?: unknown): ReplyExtras | null {
  const extras: ReplyExtras = {};
  if (steps !== undefined) {
    const parsed = parseSteps(steps);
    if (kind !== 'result' || !parsed) return null;
    extras.steps = parsed;
  }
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

import { t } from './i18n';
import { dateInTimeZone, localDateString } from './taskDates';
import { deadlineInstant } from './taskNotifications';
import { flattenToday, isLive, todayCarryDays, type ItemMap } from './taskModel';

export type MascotThought = { key: string; kind: string; taskId?: string; title?: string; ending: string };

const lines = {
  curious: [t('、いつやるのかな……', '… when should we start?'), t('、ちょっと気になる……', '… still on my mind.'), t('が終わったら、すっきりしそう……', '… imagine getting that done!')],
  today: [t('から始めるのかな……', '… first up?'), t('、今日できるかな……', '… maybe today?'), t('、今日の一歩だね……', '… a little step for today.')],
  carry: [t('、ずっと気になってる……', '… still thinking about it.'), t('、今日は進むかな……', '… a little progress today?'), t('、少しずつでもいいよね……', '… one step at a time.')],
  deadline: [t('、そろそろ期限だね……', '… due soon.'), t('、もうすぐ期限かぁ……', '… almost time.'), t('、期限が近づいてるね……', '… that deadline’s coming up.')],
  joy: [t('、終わったんだね……！', '… all done!'), t('、ひとつ片づいたね……', '… one down!'), t('、できたね……！', '… you did it!')],
  rest: [t('ちょっと伸びしようかな……', 'Time for a stretch…'), t('ひと息つこうかな……', 'Maybe a short break…'), t('ここで、のんびり待ってるね……', 'I’ll be here…')],
};

export function mascotThoughts(items: ItemMap, now: number, since: number, timeZone: string | null): MascotThought[] {
  const today = timeZone ? dateInTimeZone(timeZone, now) : localDateString(now);
  const tomorrow = new Date(`${today}T12:00:00Z`); tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
  const tomorrowDate = tomorrow.toISOString().slice(0, 10);
  const tasks = Object.values(items).filter(item => isLive(item) && item.type === 'task' && !item.filed && item.text.trim());
  const first = flattenToday(items, today, timeZone).find(row => tasks.includes(row.item) && !row.item.done)?.item;
  const thoughts: MascotThought[] = [];
  const add = (kind: keyof typeof lines, task?: typeof first, stamp = '') => {
    lines[kind].forEach((ending, index) => thoughts.push({ key: `${kind}:${task?.id ?? index}:${stamp}`, kind, taskId: task?.id,
      title: task?.text.replace(/\p{Cc}/gu, ' ').trim(), ending }));
  };
  for (const item of tasks) {
    if (item.done) {
      const completedAt = item.stamps?.done;
      if (completedAt !== undefined && completedAt >= since && completedAt <= now && now - completedAt < 300_000) add('joy', item, String(completedAt));
      continue;
    }
    add('curious', item);
    if (item.id === first?.id) add('today', item);
    if (todayCarryDays(item, today) > 0) add('carry', item);
    if (item.dueDate && item.dueDate >= today && item.dueDate <= tomorrowDate) {
      const due = item.dueTime ? deadlineInstant(item.dueDate, item.dueTime, timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone) : null;
      if (!item.dueTime || (due !== null && due > now)) add('deadline', item);
    }
  }
  add('rest');
  return thoughts;
}

export function pickMascotThought(thoughts: MascotThought[], recent: MascotThought[], random = Math.random): MascotThought | undefined {
  const last = recent.at(-1);
  const gentle = thoughts.filter(thought => thought.key !== last?.key &&
    !(last && ['carry', 'deadline'].includes(last.kind) && ['carry', 'deadline'].includes(thought.kind)));
  const fresh = gentle.filter(thought => !recent.some(previous => previous.key === thought.key));
  const available = fresh.length ? fresh : gentle;
  const kinds = [...new Set(available.map(thought => thought.kind))];
  const kind = kinds[Math.floor(random() * kinds.length)];
  const choices = available.filter(thought => thought.kind === kind);
  return choices[Math.floor(random() * choices.length)];
}

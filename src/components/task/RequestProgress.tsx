import { Bell, LoaderCircle, MessageCircle, Send } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { FunctionReturnType } from 'convex/server';
import type { api } from '../../../convex/_generated/api';
import { locale, t } from '../../lib/i18n';
import { runStatus, type Run } from './useTerminalAgent';

type Times = NonNullable<FunctionReturnType<typeof api.agent.detail>>['times'];
const clock = new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

function Elapsed({ start, end }: { start: number; end?: number }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (end) return;
    let timeout: number;
    const tick = () => {
      clearTimeout(timeout);
      if (document.hidden) return;
      const time = Date.now();
      setNow(time);
      timeout = window.setTimeout(tick, 60000 - (time - start) % 60000);
    };
    tick();
    document.addEventListener('visibilitychange', tick);
    return () => {
      clearTimeout(timeout);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [start, end]);

  const minutes = Math.max(0, Math.floor(((end ?? now) - start) / 60000));
  const hours = Math.floor(minutes / 60);
  const duration = !minutes ? t('1分未満', '<1 min') : hours
    ? t(`${hours}時間${minutes % 60}分`, `${hours}h ${minutes % 60}m`)
    : t(`${minutes}分`, `${minutes}m`);
  return <span className="request-elapsed">{duration}</span>;
}

export function RequestProgress({ run, times, dotAuto }: {
  run: Run; times: Times; dotAuto?: boolean | 'setup';
}) {
  const reply = run.state === 'question' || run.state === 'result';
  const failed = run.state === 'failed';
  const pickedUp = run.state === 'running' || reply || !!times?.claimedAt;
  const notified = run.delivery === 'sent';
  const status = runStatus(run, dotAuto);
  const title = failed ? t('依頼が停止しました', 'Request stopped')
    : run.state === 'running' ? t('Botが受け取りました', 'Picked up')
    : status.state === 'waiting' ? t('通知前の確認', 'Before notifying Dot')
    : status.state === 'sent' ? t('Dotの受取待ち', 'Waiting for Dot')
    : run.state === 'question' ? t('質問が届きました', 'Question received')
    : run.state === 'result' ? t('成果を受信', 'Result received')
    : status.label;
  // Manual pickup can skip notification. A timed-out request also has repliedAt, but no reply.
  const steps = [
    { label: t('依頼', 'Request'), icon: Send, reached: true, at: times?.submittedAt },
    ...(notified || (!pickedUp && (dotAuto !== undefined || run.requestId)) ? [{
      label: notified ? t('通知済み', 'Notified') : t('通知', 'Notify'), icon: Bell,
      reached: notified, at: notified ? times?.deliveredAt : undefined,
    }] : []),
    { label: t('作業', 'Working'), icon: LoaderCircle, reached: pickedUp, at: times?.claimedAt },
    { label: run.state === 'question' ? t('質問', 'Question') : t('返信', 'Reply'),
      icon: MessageCircle, reached: reply, at: reply ? times?.repliedAt : undefined },
  ];
  const current = steps.filter(step => step.reached).length - 1;
  const active = status.state === 'queued' || status.state === 'sent' || status.state === 'running';
  return <section className="request-progress" data-active={active || undefined} aria-label={t('依頼の進捗', 'Request progress')}>
    <div className="request-status">
      <strong role="status">{title}</strong>
      {times && <span className="request-duration">{t('依頼から', 'Total')} <Elapsed start={times.submittedAt} end={times.repliedAt} /></span>}
    </div>
    <ol>
      {steps.map(({ label, icon: Icon, reached, at }, index) => <li key={label}
        aria-current={index === current && !failed ? 'step' : undefined} data-reached={reached || undefined}>
        <span className="request-node"><Icon size={17} strokeWidth={2} aria-hidden /></span>
        <span>{label}</span>
        {at && <time dateTime={new Date(at).toISOString()}>{clock.format(at)}</time>}
      </li>)}
    </ol>
    {run.state === 'running' && run.headline && <p className="request-update" role="status">
      {run.updatedAt && <time>{clock.format(run.updatedAt)}</time>} {run.headline}
    </p>}
  </section>;
}

import { t } from '../../lib/i18n';
import { MessagesSquare, Play } from 'lucide-react';
import type { HandoffIntent } from '../../lib/taskWorkPrompt';

export function HandoffIntentControl({ intent, onChange, disabled = false }: {
  intent: HandoffIntent;
  onChange: (intent: HandoffIntent) => void;
  disabled?: boolean;
}) {
  return <div className="handoff-option">
    <span className="handoff-option-label">{t('進め方', 'Approach')}</span>
    <div className="inspector-handoff-mode" role="group" aria-label={t('AIの進め方', 'How the AI should proceed')}>
      <button type="button" className={intent === 'consult' ? 'is-on' : ''} aria-pressed={intent === 'consult'} disabled={disabled} onClick={() => onChange('consult')}><MessagesSquare size={14} aria-hidden />{t('検討する', 'Discuss')}</button>
      <button type="button" className={intent === 'execute' ? 'is-on' : ''} aria-pressed={intent === 'execute'} disabled={disabled} onClick={() => onChange('execute')}><Play size={14} aria-hidden />{t('実行する', 'Execute')}</button>
    </div>
  </div>;
}

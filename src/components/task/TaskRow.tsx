import { t } from '../../lib/i18n';
import { ChevronDown, Minus, PanelRight, Paperclip, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { fitTextarea, useAutoGrow } from '../../lib/useAutoGrow';
import { LABEL_COLORS, isTodayItem, todayCarryDays, type Item, type LabelColor } from '../../lib/taskModel';
import { liveAttachments } from '../../lib/attachments';
import { handleMetaKeyDown } from '../../lib/metaCursor';
import { QUEST_IMG, QUEST_LABEL } from '../../lib/quests';
import { DeadlineField } from './DeadlineField';
import { LabelColorPicker } from './LabelColorPicker';
import { LabelGrokBotMark } from './LabelGrokBot';
import { TaskTreeGuides } from './TaskTreeGuides';
import { TaskFold } from './TaskFold';
import { useTaskContextDrop } from '../../lib/taskContextDropReact';

/**
 * チェックマークは線を描き込みたいので、アイコンフォントではなく path を直接持つ。
 * fill / mark / ring の3層で、押し込み・描き込み・広がる輪をそれぞれ担当する。
 */
function CheckBox({
  done,
  completedByAi,
  bursting,
  todayNumber,
  onToggle,
}: {
  done: boolean;
  completedByAi: boolean;
  bursting: boolean;
  todayNumber?: number;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      className={`check${done ? ' is-checked' : ''}${completedByAi ? ' is-ai-checked' : ''}${bursting ? ' is-bursting' : ''}`}
      onClick={onToggle}
      tabIndex={-1}
      aria-pressed={done}
      aria-label={done ? (completedByAi ? t('AIが完了・未完了に戻す', 'Completed by AI. Mark incomplete') : t('未完了に戻す', 'Mark incomplete')) : t('完了にする', 'Mark complete')}
      title="⌘Enter"
    >
      <span className="check-fill" aria-hidden />
      <svg className="check-mark" viewBox="0 0 16 16" aria-hidden>
        <path d="M3.4 8.3 L6.5 11.4 L12.6 4.7" />
      </svg>
      {!done && todayNumber ? <span className="check-num">{todayNumber}</span> : null}
    </button>
  );
}

export interface TaskRowProps {
  item: Item;
  depth: number;
  hasChildren?: boolean;
  guideContinuations?: readonly boolean[];
  firstTaskDepth?: number;
  hiddenCount?: number;
  onToggleCollapse?: (id: string) => void;
  /** 親から離れて棚に置かれたサブタスクに添える親の名前 */
  context?: string;
  todayDate: string;
  timeZone?: string | null;
  todayTime: string;
  todayNumber?: number;
  isActive: boolean;
  /** 完了の演出中だけ入る。値は点灯をずらす順番 */
  burstIndex?: number;
  noteOpen: boolean;
  deadlineOpen: boolean;
  colorOpen: boolean;
  isFocusedLabel: boolean;
  registerTitle: (id: string, el: HTMLTextAreaElement | null) => void;
  registerNote: (id: string, el: HTMLTextAreaElement | null) => void;
  onKeyDown: (e: React.KeyboardEvent<HTMLTextAreaElement>, item: Item) => void;
  onNoteKeyDown: (e: React.KeyboardEvent<HTMLTextAreaElement>, item: Item) => void;
  onFocusRow: (id: string) => void;
  onTextChange: (id: string, text: string) => void;
  onNoteChange: (id: string, note: string) => void;
  onToggleDone: (id: string) => void;
  onToggleToday: (id: string) => void;
  onCycleKind: (id: string) => void;
  onSetDeadline: (id: string, dueDate: string | undefined, dueTime: string | undefined) => void;
  onDeadlineOpenChange: (id: string, open: boolean) => void;
  onColorOpenChange: (id: string, open: boolean) => void;
  onRemove: (id: string) => void;
  onTitleBlur: (id: string) => void;
  onSetLabelColor: (id: string, color: LabelColor | undefined) => void;
  onToggleLabelFocus: (id: string) => void;
  /** 詳細パネルを開く（タスクだけ） */
  onInspect: (id: string) => void;
}

export function TaskRow(props: TaskRowProps) {
  const {
    item,
    depth,
    hasChildren = false,
    guideContinuations,
    firstTaskDepth = 0,
    hiddenCount = 0,
    onToggleCollapse,
    context,
    todayDate,
    todayTime,
    todayNumber,
    isActive,
    burstIndex,
    noteOpen,
    deadlineOpen,
    colorOpen,
    isFocusedLabel,
    registerTitle,
    registerNote,
    onKeyDown,
    onNoteKeyDown,
    onFocusRow,
    onTextChange,
    onNoteChange,
    onToggleDone,
    onToggleToday,
    onCycleKind,
    onSetDeadline,
    onDeadlineOpenChange,
    onColorOpenChange,
    onRemove,
    onTitleBlur,
    onSetLabelColor,
    onToggleLabelFocus,
    onInspect,
  } = props;

  const titleRef = useAutoGrow(item.text);
  const noteRef = useAutoGrow(item.note ?? '');
  const isSection = item.type === 'section';
  const [labelActions, setLabelActions] = useState(false);
  const isToday = isTodayItem(item, todayDate, props.timeZone);
  const carryDays = todayCarryDays(item, todayDate);
  const isOverdue = !item.done && !!item.dueDate && (item.dueDate < todayDate || (item.dueDate === todayDate && !!item.dueTime && item.dueTime < todayTime));
  const contextCount = liveAttachments(item.attachments).length;
  const contextDrop = useTaskContextDrop(item.id);

  const attachTitle = (el: HTMLTextAreaElement | null) => {
    titleRef.current = el;
    registerTitle(item.id, el);
  };

  const attachNote = (el: HTMLTextAreaElement | null) => {
    noteRef.current = el;
    registerNote(item.id, el);
  };

  return (
    <li
      id={isSection && depth === 0 ? `label-${item.id}` : undefined}
      className={[
        'row',
        isSection ? 'row--section' : 'row--task',
        depth <= firstTaskDepth ? 'row--root' : '',
        item.done ? 'is-done' : '',
        isActive ? 'is-active' : '',
        !isSection && contextDrop.active ? 'is-context-drop-target' : '',
        burstIndex === undefined ? '' : 'is-bursting',
      ]
        .filter(Boolean)
        .join(' ')}
      data-row-id={item.id}
      {...(!isSection ? contextDrop.handlers : undefined)}
      style={
        {
          '--depth': depth,
          '--tree-offset': firstTaskDepth,
          '--burst-i': Math.min(burstIndex ?? 0, 6),
          ...(item.color ? { '--label-color': LABEL_COLORS[item.color] } : null),
        } as React.CSSProperties
      }
    >
      <div className="row-main">
        <TaskTreeGuides depth={depth} hasChildren={hasChildren && !isSection} continuations={guideContinuations} firstTaskDepth={firstTaskDepth} />
        <div className="row-mark">
          {isSection ? (
            <span className="row-section-mark" aria-hidden />
          ) : (
            <CheckBox
              done={item.done}
              completedByAi={item.done && item.completedBy === 'ai'}
              bursting={burstIndex !== undefined}
              todayNumber={todayNumber}
              onToggle={() => onToggleDone(item.id)}
            />
          )}
        </div>

        <div className="row-text">
          {context ? <span className="row-context">{context} ›</span> : null}
          <textarea
            ref={attachTitle}
            rows={1}
            className={`row-title${isSection ? ' row-title--section' : ''}`}
            value={item.text}
            placeholder={isSection ? t('ラベル', 'Label') : t('タスク', 'Task')}
            spellCheck={false}
            onChange={(e) => onTextChange(item.id, e.target.value)}
            onFocus={() => onFocusRow(item.id)}
            onBlur={() => onTitleBlur(item.id)}
            onKeyDown={(e) => onKeyDown(e, item)}
            aria-label={isSection ? t('ラベル', 'Label') : t('タスク', 'Task')}
          />
          {!isSection && item.completionCriteria ? (
            <button type="button" className="row-details" onClick={() => onInspect(item.id)} tabIndex={-1} aria-label={t('完了条件を編集', 'Edit completion criteria')}>
              <span className="row-criteria">{t('完了条件', 'Completion criteria')} {item.completionCriteria}</span>
            </button>
          ) : null}
          {noteOpen || item.note ? (
            <textarea
              ref={attachNote}
              rows={1}
              className="row-note"
              value={item.note ?? ''}
              placeholder={t('メモ', 'Notes')}
              spellCheck={false}
              onChange={(e) => onNoteChange(item.id, e.target.value)}
              onFocus={(e) => {
                fitTextarea(e.currentTarget);
                onFocusRow(item.id);
              }}
              onBlur={(e) => { e.currentTarget.scrollTop = 0; }}
              onKeyDown={(e) => onNoteKeyDown(e, item)}
              aria-label={t('メモ', 'Notes')}
            />
          ) : null}
        </div>

        {isSection && <button type="button" hidden className="label-actions-toggle"
          aria-label={t(`${item.text.trim() || 'ラベル'}の操作`, `Actions for ${item.text.trim() || 'label'}`)}
          aria-expanded={labelActions || colorOpen}
          onClick={() => {
            if (colorOpen) onColorOpenChange(item.id, false);
            setLabelActions(!labelActions && !colorOpen);
          }}>
          <ChevronDown size={18} />
        </button>}
        <div className={`row-meta${isSection ? ' row-meta--section' : ''}`}>
          {!isSection && !item.done && (hasChildren || hiddenCount > 0) && onToggleCollapse &&
            <TaskFold text={item.text} hidden={hiddenCount} onToggle={() => onToggleCollapse(item.id)} />}
          {isSection ? <LabelGrokBotMark labelId={item.id} labelName={item.text} onFocus={() => onFocusRow(item.id)} /> : null}
          {isSection ? (
            <LabelColorPicker
              color={item.color}
              isOpen={colorOpen}
              onOpenChange={(open) => onColorOpenChange(item.id, open)}
              onSelect={(color) => onSetLabelColor(item.id, color)}
              dataMeta="color"
              onChipKeyDown={handleMetaKeyDown}
              onChipFocus={() => onFocusRow(item.id)}
            />
          ) : null}

          {isSection ? (
            <button
              type="button"
              data-meta="focus"
              className={`meta-focus${isFocusedLabel ? ' is-on' : ''}`}
              onClick={() => onToggleLabelFocus(item.id)}
              onKeyDown={handleMetaKeyDown}
              onFocus={() => onFocusRow(item.id)}
              tabIndex={-1}
              aria-pressed={isFocusedLabel}
              aria-label={isFocusedLabel ? t('フォーカスから外す', 'Remove from focus') : t('フォーカスに追加', 'Add to focus')}
              title={isFocusedLabel ? t('フォーカスから外す', 'Remove from focus') : t('フォーカスに追加', 'Add to focus')}
            >
              {isFocusedLabel ? <Minus size={15} aria-hidden /> : <Plus size={15} aria-hidden />}
            </button>
          ) : null}

          {isSection ? null : (
            <>
              <button
                type="button"
                data-meta="kind"
                className={`meta-kind${item.kind ? ' is-set' : ''}`}
                onClick={() => onCycleKind(item.id)}
                onKeyDown={handleMetaKeyDown}
                onFocus={() => onFocusRow(item.id)}
                tabIndex={-1}
                aria-label={item.kind ? QUEST_LABEL[item.kind] : t('クエスト種別を選ぶ', 'Choose quest type')}
                title={`${item.kind ? QUEST_LABEL[item.kind] : t('クエスト種別', 'Quest type')}${t('（⌥M）', ' (⌥M)')}`}
              >
                {item.kind ? <img src={QUEST_IMG[item.kind]} alt="" /> : <span aria-hidden>◇</span>}
              </button>

              <button
                type="button"
                data-meta="today"
                className={`meta-today${isToday ? ' is-on' : ''}`}
                onClick={() => onToggleToday(item.id)}
                onKeyDown={handleMetaKeyDown}
                onFocus={() => onFocusRow(item.id)}
                tabIndex={-1}
                aria-pressed={isToday}
                aria-label={isToday ? t(`today から外す${carryDays > 0 ? `（${carryDays}日持ち越し）` : ''}`, `Remove from Today${carryDays > 0 ? ` (carried over for ${carryDays} ${carryDays === 1 ? 'day' : 'days'})` : ''}`) : t('today に入れる', 'Add to Today')}
                title={carryDays > 0 ? t(`Todayから${carryDays}日持ち越し（⌥T）`, `Carried over for ${carryDays} ${carryDays === 1 ? 'day' : 'days'} (⌥T)`) : '⌥T'}
              >
                today{carryDays > 0 ? <span className="today-carry">+{carryDays}</span> : null}
              </button>

              <DeadlineField
                dueDate={item.dueDate}
                dueTime={item.dueTime}
                isOverdue={isOverdue}
                isOpen={deadlineOpen}
                onOpenChange={(open) => onDeadlineOpenChange(item.id, open)}
                onSave={(dueDate, dueTime) => onSetDeadline(item.id, dueDate, dueTime)}
                dataMeta="deadline"
                onChipKeyDown={handleMetaKeyDown}
                onChipFocus={() => onFocusRow(item.id)}
              />
            </>
          )}

          <button
            type="button"
            data-meta="remove"
            className="meta-remove"
            onClick={() => onRemove(item.id)}
            onKeyDown={handleMetaKeyDown}
            onFocus={() => onFocusRow(item.id)}
            tabIndex={-1}
            aria-label={isSection ? t('ラベルを削除', 'Delete label') : t('削除', 'Delete')}
            title={isSection ? t('ラベルを削除', 'Delete label') : '⌘⌫'}
          >
            <Trash2 size={14} />
          </button>

          {isSection ? null : (
            <button
              type="button"
              data-meta="inspect"
              className={`meta-inspect${contextCount > 0 ? ' has-context' : ''}`}
              onClick={() => onInspect(item.id)}
              onKeyDown={handleMetaKeyDown}
              onFocus={() => onFocusRow(item.id)}
              tabIndex={-1}
              aria-label={contextCount > 0 ? t(`詳細を開く（コンテキスト ${contextCount} 件）`, `Open details (${contextCount} ${contextCount === 1 ? 'attachment' : 'attachments'})`) : t('詳細を開く', 'Open details')}
              title={contextCount > 0 ? t(`コンテキスト ${contextCount} 件・詳細（⌘I）`, `${contextCount} ${contextCount === 1 ? 'attachment' : 'attachments'} · Details (⌘I)`) : t('詳細（⌘I）', 'Details (⌘I)')}
            >
              {contextCount > 0 ? (
                <>
                  <Paperclip size={12} aria-hidden />
                  <span className="meta-inspect-count">{contextCount}</span>
                </>
              ) : (
                <PanelRight size={14} />
              )}
            </button>
          )}
        </div>
      </div>
    </li>
  );
}

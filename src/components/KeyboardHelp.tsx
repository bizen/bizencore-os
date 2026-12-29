import { t } from '../lib/i18n';
import { useRef, useState } from 'react';
import { ArrowDown, Check, ChevronRight, Copy, ExternalLink } from 'lucide-react';
import { SHORTCUTS } from '../lib/shortcuts';

const MCP_URL = 'https://terminal.bizencore.com/mcp';

export function KeyboardHelp({ onClose }: { onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  const mcpRef = useRef<HTMLElement>(null);

  const copyUrl = async () => {
    try {
      await navigator.clipboard.writeText(MCP_URL);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div
      className="help-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={t("ヘルプ", 'Help')}
      onClick={onClose}
    >
      <div className="help-panel" onClick={(e) => e.stopPropagation()}>
        <div className="help-head">
          <h2 className="help-title">{t('ヘルプ', 'Help')}</h2>
          <div className="help-head-actions">
            <button
              type="button"
              className="help-jump"
              onClick={() => mcpRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
            >
              {t('MCP接続', 'MCP connection')} <ArrowDown size={13} aria-hidden />
            </button>
            <button type="button" className="ghost-btn" onClick={onClose} autoFocus>
              {t('閉じる', 'Close')}
            </button>
          </div>
        </div>
        <h3 className="help-section-title">{t('キーボードショートカット', 'Keyboard shortcuts')}</h3>
        <dl className="help-list">
          {SHORTCUTS.map((shortcut) => (
            <div key={shortcut.keys} className="help-row">
              <dt className="help-keys">{shortcut.keys}</dt>
              <dd className="help-label">{shortcut.label}</dd>
            </div>
          ))}
        </dl>
        <p className="muted help-foot">
          {t('Windows / Linux では ⌘ を Ctrl、⌥ を Alt に読み替えてください。', 'On Windows and Linux, use Ctrl for ⌘ and Alt for ⌥.')}
        </p>
        <section ref={mcpRef} className="help-mcp" aria-labelledby="help-mcp-title">
          <h3 id="help-mcp-title">{t('MCP接続', 'MCP connection')}</h3>
          <div className="help-mcp-url">
            <code>{MCP_URL}</code>
            <button
              type="button"
              className="help-mcp-copy"
              onClick={copyUrl}
              aria-label={copied ? t('コピー済み', 'Copied') : t('接続URLをコピー', 'Copy connection URL')}
              title={copied ? t('コピー済み', 'Copied') : t('接続URLをコピー', 'Copy connection URL')}
            >
              {copied ? <Check size={15} aria-hidden /> : <Copy size={15} aria-hidden />}
            </button>
          </div>
          <p className="help-mcp-intro">{t('接続時にbizencoreアカウントで認証します。', 'Sign in with your bizencore account to connect.')}</p>
          <p className="help-mcp-intro">{t('AIとの会話では「bizencoreのwork_on_taskで進めて」と伝えてください。MCP Apps対応クライアントではピッカーで選べます。MCP Appsが使えなければ選択フォーム、フォームも使えなければ番号リストを使います。どちらも、まずラベルを選び、次にそのラベルのタスクを選びます。選択後はAIが内容と残作業を整理します。詳細パネルやMCP Appsで「検討する／実行する」を選んだ場合、その意図を引き継ぎます。未選択の場合だけ進め方を確認し、回答を待ちます。タスクの詳細パネルでは「MCPで進める／内容だけ渡す」も選べます。MCP接続時は完了または途中経過を記録します。', 'Ask your assistant to use bizencore’s work_on_task. Pick a label, then a task in the MCP app, form or numbered list. The assistant will review the task and remaining work. It will use the intent you selected in task details or MCP Apps, or ask how to proceed. In task details, choose whether to use MCP or share content only. With MCP, the assistant can record progress and completion.')}</p>

          <details className="help-mcp-guide">
            <summary>ChatGPT <ChevronRight size={15} aria-hidden /></summary>
            <ol>
              <li>{t('Web版の設定で「Apps」の開発者モードを有効にする。', 'In the web app, enable Developer mode in Apps settings.')}</li>
              <li>{t('「Apps → Create」で上のURLを登録し、ツールをスキャンする。', 'Go to Apps → Create, enter the URL above and scan for tools.')}</li>
              <li>{t('bizencoreで認証し、チャットのツールから作成したアプリを選ぶ。', 'Sign in to bizencore and select the app in your chat tools.')}</li>
            </ol>
            <p>{t('タスクの追加・更新には、フルMCP対応のBusiness / Enterprise / Eduワークスペースが必要です。', 'Adding and editing tasks requires a Business, Enterprise or Edu workspace with full MCP support.')}</p>
            <a href="https://help.openai.com/en/articles/12584461-developer-mode-and-mcp-apps-in-chatgpt" target="_blank" rel="noopener noreferrer">
              {t('公式手順', 'Official guide')} <ExternalLink size={12} aria-hidden />
            </a>
          </details>

          <details className="help-mcp-guide">
            <summary>Claude <ChevronRight size={15} aria-hidden /></summary>
            <ol>
              <li>{t('「Customize → Connectors → + → Add custom connector」を開く。', 'Open Customize → Connectors → + → Add custom connector.')}</li>
              <li>{t('上のURLを登録し、「Connect」からbizencoreで認証する。', 'Enter the URL above and select Connect to sign in to bizencore.')}</li>
              <li>{t('チャットの「+ → Connectors」でbizencoreを有効にする。', 'In chat, enable bizencore under + → Connectors.')}</li>
            </ol>
            <p>{t('Team / Enterpriseでは、先に組織のOwnerによる追加が必要です。', 'On Team and Enterprise, an organization owner must add it first.')}</p>
            <a href="https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp" target="_blank" rel="noopener noreferrer">
              {t('公式手順', 'Official guide')} <ExternalLink size={12} aria-hidden />
            </a>
          </details>

          <details className="help-mcp-guide">
            <summary>Codex <ChevronRight size={15} aria-hidden /></summary>
            <p>{t('ターミナルで登録・認証します。ツールが見えない場合は新しいセッションを開いてください。', 'Register and sign in from your terminal. Start a new session if the tools don’t appear.')}</p>
            <pre><code>{`codex mcp add bizencore --url ${MCP_URL}\ncodex mcp login bizencore`}</code></pre>
            <p>{t('CLIでは', 'In the CLI, run ')} <code>$bizencore-work-on-task</code> {t('を起動すると、ラベルとタスクを会話で選べます（スキルのインストールが必要）。Desktopではチャットで「bizencoreのwork_on_taskを使って」と依頼できます。', ' to pick a label and task in chat (requires the skill). On desktop, ask to use bizencore’s work_on_task.')}</p>
            <a href="https://developers.openai.com/codex/mcp" target="_blank" rel="noopener noreferrer">
              {t('公式手順', 'Official guide')} <ExternalLink size={12} aria-hidden />
            </a>
          </details>

          <details className="help-mcp-guide">
            <summary>Claude Code <ChevronRight size={15} aria-hidden /></summary>
            <p>{t('ターミナルで登録し、Claude Codeの「/mcp」から認証します。', 'Register in your terminal, then sign in through /mcp in Claude Code.')}</p>
            <pre><code>{`claude mcp add --transport http --scope user bizencore ${MCP_URL}`}</code></pre>
            <p>{t('CLIでは「/mcp__bizencore__work_on_task」を起動できます。DesktopのCodeタブでは、コマンドが見えなければチャットで同じ名前を指定してください。', 'Run /mcp__bizencore__work_on_task in the CLI. In the desktop Code tab, ask for the same command in chat if it doesn’t appear.')}</p>
            <a href="https://code.claude.com/docs/en/mcp" target="_blank" rel="noopener noreferrer">
              {t('公式手順', 'Official guide')} <ExternalLink size={12} aria-hidden />
            </a>
          </details>
        </section>
      </div>
    </div>
  );
}

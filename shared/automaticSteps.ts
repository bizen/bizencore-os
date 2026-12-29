import type { PlanStep } from './agentReply';

export function automaticSteps(steps: PlanStep[]): PlanStep[] {
  // A bot can suggest an external action, but it is never a draft assignment.
  const external = /送信|送付|送る|送って|提出(?!期限|条件|方法|先)|公開(?!情報|資料)|投稿する|購入|決済|支払|振込|削除|承認|署名|申し込む|(?:応募|申請|予約|契約|連絡|発注|登録|解約|投稿)(?:する|して|$)|\b(send|submit|apply|publish|post|purchase|buy|pay|delete|approve|sign|book|transfer|deploy|contact|cancel|register)\b/i;
  return steps.map(step => step.owner === 'ai' && external.test(step.text.normalize('NFKC'))
    ? { text: step.text, owner: 'human', ready: false } : step);
}

export function planningInstructions(en: boolean) {
  return en
    ? 'Only research, analyze or draft. Do the task directly when possible. For one missing input, ask one question. Only for multiple distinct deliverables or human handoffs, return kind=result with a summary in body and 2–10 steps in order: {text,owner,ready}. Give each step enough context to stand alone. Use owner ai only for research, analysis or drafts. Independent AI steps start automatically with ready=true. Other AI steps wait for earlier results or human completion. Reserve decisions, applications, sending, payments and all external actions for human with ready=false. Do not execute proposed steps yourself. Respond in English unless requested otherwise.'
    : '調査・分析・下書きに限り、一つの成果で済むなら直接返す。情報が一つ足りなければquestionで聞く。複数の成果や人との分担が必要なときだけkind=result、bodyに要約、stepsに順番に2〜10件の{text,owner,ready}を返す。各工程は単独で理解できる作業名にする。aiは調査・分析・下書きに限定。独立したaiの作業だけready=trueで自動開始。ほかのaiは先行する成果・人の完了を待つ。判断・応募・送信・支払いなど外部への操作はhumanでready=false。提案した工程は別の依頼が届くまで実行しない。';
}

export function stepInstructions(en: boolean, canRefine: boolean) {
  const work = en
    ? 'Work only on this step. Research, analysis and drafts only. Do not send, submit, purchase or take external actions. Ask one question if needed. Return the deliverable in body in English unless requested otherwise.'
    : 'この工程だけを進める。調査・分析・下書きに限定し、送信・応募・購入など外部への操作はしない。不明点はquestionで一つずつ聞く。成果はbodyに返す。';
  if (!canRefine) return work + (en ? ' Omit steps.' : 'stepsは省略する。');
  return work + (en
    ? ' Omit steps unless the remaining work must change. Only then include the full replacement for remainingSteps in result.steps. Keep human steps unchanged in order. Do not include the current or completed work.'
    : '原則stepsは省略する。残りの工程に変更が必要な場合だけremainingStepsの更新後の全件をresultのstepsに含める。人の工程は順序・内容を維持。今の工程や完了済みの工程は含めない。');
}

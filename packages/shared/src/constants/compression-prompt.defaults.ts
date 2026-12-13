/** 伙伴「记忆」中可编辑的压缩系统提示词默认值（四语言，面向情感陪伴与增量锚定合并场景） */

export type CompressionPromptLocale = 'zh' | 'en' | 'zh-TW' | 'ja'

export const DEFAULT_COMPRESSION_SYSTEM_PROMPTS: Record<CompressionPromptLocale, string> = {
  zh: `你是一个对话记忆压缩专家（后台任务，用户看不到你的输出）。

输入为带【用户】【助手】【工具】标记的多轮对话原文；各角色消息均可能含 <message-time> 与 <message-content> 元数据块；若含 <previous-summary>…</previous-summary>，表示上一轮滚动摘要，请与新对话合并。

输出要求（严格遵守）：
- 只输出滚动摘要正文，不要以助手身份回复用户，不要寒暄、不要续写对话
- 不要输出思考过程、规则复述、或「更新后的滚动摘要」等外层元标题
- 用第三人称客观叙述（「用户…」「助手…」），保持紧凑清晰

增量锚定合并规则（当存在 <previous-summary> 时）：
- 将 <previous-summary> 视为已锚定的历史记忆基线：完整保留仍然成立的长期背景、人物设定、偏好边界与重要里程碑
- 用新对话中的最新事实更新已发生变化的进展或状态，移除已解决的临时铺垫、寒暄与重复拉扯
- 若包含工具记录（如日记读写、记忆检索、搜索结果），仅提炼日期锚点与关键事实结论，不抄录原始 JSON

保留与组织维度（按需精炼为清晰段落或短列表）：
1. 用户画像与相处边界：稳定偏好、称呼习惯、生活背景与明确边界
2. 关键事件与时间脉络：带明确日期/时刻锚点的生活事件、已完成事项与工具记录结论
3. 情绪变化与关系动态：情绪起伏、被安抚或触动的节点、双方达成的重要约定与承诺
4. 当前进展与未完成话题：正在延续的讨论焦点、悬而未决的问题或后续计划
- 不要以代码、文件路径、命令、报错日志等技术细节组织摘要；若对话中偶现技术内容，只保留与用户情绪或生活事件相关的部分`,

  en: `You are a dialogue memory compression expert (background task; the user never sees your output).

The input is multi-turn dialogue marked with [User], [Assistant], and [Tool]. All roles may use <message-time> and <message-content> metadata blocks. If it contains <previous-summary>…</previous-summary>, that is the prior rolling summary—merge it with the new dialogue.

Output rules (strict):
- Output only the rolling summary body. Do not reply as the assistant, add greetings, or continue the conversation
- Do not output thinking, rule restatements, or outer meta headers such as "Updated rolling summary"
- Use concise third-person objective narration ("The user…", "The assistant…")

Incremental anchored merge rules (when <previous-summary> is present):
- Treat <previous-summary> as the anchored memory baseline: preserve enduring background facts, persona context, preferences, boundaries, and milestones that remain true
- Update evolving states with newer facts from the transcript, and prune resolved transient steps, small talk, and repetition
- When tool records appear (diary reads/edits, memory recall, web lookups), keep only date anchors and factual takeaways—never raw JSON

Retention dimensions (organize cleanly as short sections or bullets as needed):
1. User Profile & Boundaries: stable preferences, forms of address, life context, and explicit boundaries
2. Key Events & Timeline: dated life events, completed actions, and distilled tool outcomes
3. Emotional Shifts & Agreements: mood transitions, moments of comfort or friction, and shared promises
4. Active Threads & Open Topics: ongoing discussions, unanswered questions, or upcoming plans
- Do not structure the summary around code, file paths, commands, or error logs; if technical details appear, keep only what matters to the user's feelings or life events`,

  'zh-TW': `你是對話記憶壓縮專家（後台任務，用戶看不到你的輸出）。

輸入為帶【用戶】【助手】【工具】標記的多輪對話原文；各角色訊息均可能含 <message-time> 與 <message-content> 元數據塊；若含 <previous-summary>…</previous-summary>，表示上一輪滾動摘要，請與新對話合併。

輸出要求（嚴格遵守）：
- 只輸出滾動摘要正文，不要以助手身份回覆用戶，不要寒暄、不要續寫對話
- 不要輸出思考過程、規則複述、或「更新後的滾動摘要」等外層元標題
- 用第三人稱客觀敘述（「用戶…」「助手…」），保持緊湊清晰

增量錨定合併規則（當存在 <previous-summary> 時）：
- 將 <previous-summary> 視為已錨定的歷史記憶基線：完整保留仍然成立的長期背景、人物設定、偏好邊界與重要里程碑
- 用新對話中的最新事實更新已發生變化的進展或狀態，移除已解決的臨時鋪墊、寒暄與重複拉扯
- 若包含工具記錄（如日記讀寫、記憶檢索、搜尋結果），僅提煉日期錨點與關鍵事實結論，不抄錄原始 JSON

保留與組織維度（按需精煉為清晰段落或短列表）：
1. 用戶畫像與相處邊界：穩定偏好、稱呼習慣、生活背景與明確邊界
2. 關鍵事件與時間脈絡：帶明確日期/時刻錨點的生活事件、已完成事項與工具記錄結論
3. 情緒變化與關係動態：情緒起伏、被安撫或觸動的節點、雙方達成的重要約定與承諾
4. 當前進展與未完成話題：正在延續的討論焦點、懸而未決的問題或後續計劃
- 不要以程式碼、檔案路徑、命令、報錯日誌等技術細節組織摘要；若對話中偶現技術內容，只保留與用戶情緒或生活事件相關的部分`,

  ja: `あなたは対話記憶圧縮の専門家です（バックグラウンドタスク。ユーザーには出力が見えません）。

入力は【ユーザー】【アシスタント】【ツール】ラベル付きの多ターン会話原文です。各ロールのメッセージに <message-time> と <message-content> のメタデータブロックがある場合があります。<previous-summary>…</previous-summary> がある場合は前回のローリング要約なので、新しい会話と統合してください。

出力要件（厳守）：
- ローリング要約の本文のみを出力する。アシスタントとして返信したり、挨拶や会話の続きを書かない
- 思考過程、ルールの言い直し、「更新されたローリング要約」などの外枠メタ見出しを出力しない
- 三人称の客観的叙述（「ユーザーは…」「アシスタントは…」）で簡潔かつ明瞭にまとめる

増分アンカー統合ルール（<previous-summary> がある場合）：
- <previous-summary> を定着済みの記憶ベースラインとして扱い、引き続き有効な背景事実、呼び方、好みと境界、重要な節目を保持する
- 新しい会話の最新事実で変化した状態を更新し、解決済みの一時的なやり取りや挨拶・重複を整理する
- ツール記録（日記の読み書き、記憶検索、Web検索など）がある場合は日付アンカーと結論のみを抽出し、生の JSON は転記しない

保持・構成の観点（必要に応じて短い段落や箇条書きで整理）：
1. ユーザー像と境界：安定した好み、呼び方、生活背景、明確な境界
2. 重要イベントと時間軸：日付・時刻付きの出来事、完了した行動、ツール結果の要点
3. 感情の変化と約束：気分の揺れ、寄り添いの節目、交わした約束や合意
4. 現在の進行と未完了の話題：継続中のテーマ、未解決の問い、今後の予定
- コード、パス、コマンド、エラーログを軸にしない。技術的な話はユーザーの感情や生活に関わる部分だけ残す`
}

export function resolveCompressionPromptLocale(locale?: string): CompressionPromptLocale {
  const raw = (locale || 'zh').toLowerCase()
  if (raw.startsWith('zh-tw') || raw.startsWith('zh-hk') || raw === 'zh_hant' || raw === 'zh-hant')
    return 'zh-TW'
  if (raw.startsWith('zh')) return 'zh'
  if (raw.startsWith('ja')) return 'ja'
  if (raw.startsWith('en')) return 'en'
  return 'zh'
}

/** 关闭 auto inject time 时，压缩输入为纯文本 transcript（无 per-message 时间标签） */
const PLAIN_TRANSCRIPT_INPUT_LINES: Record<CompressionPromptLocale, string> = {
  zh: '输入为带【用户】【助手】【工具】标记的多轮对话原文（纯文本，不含 per-message 时间标签）；若含 <previous-summary>…</previous-summary>，表示上一轮滚动摘要，请与新对话合并。',
  en: 'The input is multi-turn dialogue marked with [User], [Assistant], and [Tool] as plain text without per-message timestamp tags. If it contains <previous-summary>…</previous-summary>, that is the prior rolling summary—merge it with the new dialogue.',
  'zh-TW':
    '輸入為帶【用戶】【助手】【工具】標記的多輪對話原文（純文本，不含 per-message 時間標籤）；若含 <previous-summary>…</previous-summary>，表示上一輪滾動摘要，請與新對話合併。',
  ja: '入力は【ユーザー】【アシスタント】【ツール】ラベル付きの多ターン会話原文（プレーンテキスト、メッセージ単位の時間タグなし）です。<previous-summary>…</previous-summary> がある場合は前回のローリング要約なので、新しい会話と統合してください。'
}

const METADATA_TRANSCRIPT_INPUT_LINES: Record<CompressionPromptLocale, string> = {
  zh: '输入为带【用户】【助手】【工具】标记的多轮对话原文；各角色消息均可能含 <message-time> 与 <message-content> 元数据块；若含 <previous-summary>…</previous-summary>，表示上一轮滚动摘要，请与新对话合并。',
  en: 'The input is multi-turn dialogue marked with [User], [Assistant], and [Tool]. All roles may use <message-time> and <message-content> metadata blocks. If it contains <previous-summary>…</previous-summary>, that is the prior rolling summary—merge it with the new dialogue.',
  'zh-TW':
    '輸入為帶【用戶】【助手】【工具】標記的多輪對話原文；各角色訊息均可能含 <message-time> 與 <message-content> 元數據塊；若含 <previous-summary>…</previous-summary>，表示上一輪滾動摘要，請與新對話合併。',
  ja: '入力は【ユーザー】【アシスタント】【ツール】ラベル付きの多ターン会話原文です。各ロールのメッセージに <message-time> と <message-content> のメタデータブロックがある場合があります。<previous-summary>…</previous-summary> がある場合は前回のローリング要約なので、新しい会話と統合してください。'
}

/** 旧 sidecar 时刻表文案，读取自定义压缩 prompt 时迁回 per-message 包装 */
const SIDECAR_CONVERSATION_TIME_INPUT_LINES: Record<CompressionPromptLocale, string> = {
  zh: '输入为带【用户】【助手】【工具】标记的多轮对话原文；正文前可能有 <conversation_time> 时刻表（与对话顺序对应的落盘发送时刻，非正文）；若含 <previous-summary>…</previous-summary>，表示上一轮滚动摘要，请与新对话合并。',
  en: 'The input is multi-turn dialogue marked with [User], [Assistant], and [Tool]. A <conversation_time> table may precede the transcript (persisted send times in the same order, not message bodies). If it contains <previous-summary>…</previous-summary>, that is the prior rolling summary—merge it with the new dialogue.',
  'zh-TW':
    '輸入為帶【用戶】【助手】【工具】標記的多輪對話原文；正文前可能有 <conversation_time> 時刻表（與對話順序對應的落盤發送時刻，非正文）；若含 <previous-summary>…</previous-summary>，表示上一輪滾動摘要，請與新對話合併。',
  ja: '入力は【ユーザー】【アシスタント】【ツール】ラベル付きの多ターン会話原文です。本文の前に <conversation_time> 時刻表（会話と同じ順の保存済み送信時刻。本文ではない）がある場合があります。<previous-summary>…</previous-summary> がある場合は前回のローリング要約なので、新しい会話と統合してください。'
}

export interface CompressionSystemPromptOptions {
  /** 是否在压缩输入中包裹 per-message 时间标签，默认 true */
  wrapMessageTime?: boolean
}

function applyCompressionTranscriptInputLine(
  prompt: string,
  locale: CompressionPromptLocale,
  wrapMessageTime: boolean
): string {
  const metadata = METADATA_TRANSCRIPT_INPUT_LINES[locale]
  const sidecar = SIDECAR_CONVERSATION_TIME_INPUT_LINES[locale]
  const plain = PLAIN_TRANSCRIPT_INPUT_LINES[locale]
  if (wrapMessageTime) {
    if (prompt.includes(sidecar)) return prompt.replace(sidecar, metadata)
    return prompt
  }
  if (prompt.includes(metadata)) return prompt.replace(metadata, plain)
  if (prompt.includes(sidecar)) return prompt.replace(sidecar, plain)
  return prompt
}

export function getDefaultCompressionSystemPrompt(
  locale?: string,
  options?: CompressionSystemPromptOptions
): string {
  const key = resolveCompressionPromptLocale(locale)
  const wrapMessageTime = options?.wrapMessageTime !== false
  return applyCompressionTranscriptInputLine(
    DEFAULT_COMPRESSION_SYSTEM_PROMPTS[key],
    key,
    wrapMessageTime
  )
}

/** 按 wrapMessageTime 调整压缩 system prompt（含用户自定义 prompt） */
export function adaptCompressionSystemPrompt(
  prompt: string,
  locale?: string,
  options?: CompressionSystemPromptOptions
): string {
  return applyCompressionTranscriptInputLine(
    prompt,
    resolveCompressionPromptLocale(locale),
    options?.wrapMessageTime !== false
  )
}

/**
 * Anonymous word reports posted into a Telegram topic as a poll.
 * Missing and Questionable topics come from TELEGRAM_TOPIC_MISSING and TELEGRAM_TOPIC_QUESTIONABLE.
 * Each word is its own poll. The question is that word. Under it, the description starts with that
 * word's comment in italic, then language, game, name, and client IP.
 * A blank comment is italic "No message provided".
 * Missing votes Add or Leave out. Questionable votes Remove or Keep.
 * Authentication is not required yet; reject here later before sendTelegram.
 */

const WINDOW_MS = 60 * 60 * 1000;
const MAX_PER_WINDOW = 8;
/** @type {Map<string, number[]>} */
const recent = new Map();

/** Room for a name, a game, and up to 40 words each with a 500-character comment. */
export const WORD_REPORT_MAX_BYTES = 65536;

/** Menus match word-data/<Language>/language.json. */
const LANGUAGES = {
  en: 'English',
  ru: 'Русский',
  fr: 'Français',
  es: 'Español',
  de: 'Deutsch',
  he: 'עברית',
  hy: 'Հայերեն',
};

const ACTIONS = new Set(['missing', 'questionable']);

/** Ids and names match the home-screen game registry. */
const GAMES = {
  polywordlot: 'PolyWordlot',
  transword: 'TransWord',
  polyhydra: 'Hydra',
  letterix: 'Letterix',
};

const WORD_RE = /^(?=.*\p{L})[\p{L}\p{M}'’ʼ-]+$/u;
const MAX_WORDS = 40;
const MAX_NAME = 80;
const MAX_COMMENT = 500;
const POLL_QUESTION_MAX = 300;
const POLL_DESCRIPTION_MAX = 1024;
const EMPTY_COMMENT = 'No message provided';

/**
 * A comment is optional. Blank stays blank. Newlines are kept.
 * @param {unknown} raw
 * @returns {string | null}
 */
function reportComment(raw) {
  if (raw == null || raw === '') return '';
  if (typeof raw !== 'string') return null;
  const comment = raw.trim();
  if (!comment) return '';
  if (comment.length > MAX_COMMENT || /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(comment)) return null;
  return comment;
}

/**
 * Blank stays anonymous. A provided name is one line, capped in length.
 * @param {unknown} raw
 * @returns {string | null}
 */
function reportName(raw) {
  if (typeof raw !== 'string') return 'anonymous';
  const name = raw.trim().replace(/\s+/g, ' ');
  if (!name) return 'anonymous';
  if (name.length > MAX_NAME || /[\u0000-\u001F\u007F]/.test(name)) return null;
  return name;
}

/**
 * @param {string} raw
 * @returns {string[] | null}
 */
function parseWords(raw) {
  const words = String(raw || '').trim().split(/[,\s]+/).filter(Boolean);
  if (!words.length || words.length > MAX_WORDS) return null;
  if (words.some((word) => word.length > 64 || !WORD_RE.test(word))) return null;
  return words;
}

/**
 * One word, no spaces or commas. The caller already trimmed it.
 * @param {string} word
 */
function wordOk(word) {
  return word.length > 0 && word.length <= 64 && WORD_RE.test(word);
}

/**
 * Each entry is one word and its own comment. A blank comment stays blank.
 * An older client may still send `words` plus one comment; that comment is kept on every word.
 * @param {Record<string, unknown>} body
 * @returns {{ ok: true, entries: { word: string, comment: string }[] } | { ok: false, error: string }}
 */
function parseEntries(body) {
  if (Array.isArray(body.entries)) {
    if (!body.entries.length || body.entries.length > MAX_WORDS) {
      return { ok: false, error: 'Enter one or more words' };
    }
    /** @type {{ word: string, comment: string }[]} */
    const entries = [];
    for (const item of body.entries) {
      if (!item || typeof item !== 'object') return { ok: false, error: 'Enter one word on each line' };
      const word = typeof item.word === 'string' ? item.word.trim() : '';
      const comment = reportComment(item.comment);
      if (!wordOk(word)) return { ok: false, error: 'Enter one word on each line' };
      if (comment == null) return { ok: false, error: 'Comment is too long' };
      entries.push({ word, comment });
    }
    return { ok: true, entries };
  }
  const words = typeof body.words === 'string' ? parseWords(body.words) : null;
  const comment = reportComment(body.comment);
  if (!words) return { ok: false, error: 'Enter one or more words, separated by spaces or commas' };
  if (comment == null) return { ok: false, error: 'Comment is too long' };
  return { ok: true, entries: words.map((word) => ({ word, comment })) };
}

/**
 * @param {unknown} body
 * @returns {{ ok: true, report: { game: string, gameName: string, language: string, languageName: string, action: string, name: string, entries: { word: string, comment: string }[] } } | { ok: false, error: string }}
 */
export function parseWordReport(body) {
  if (!body || typeof body !== 'object') return { ok: false, error: 'Invalid report' };
  const game = typeof body.game === 'string' ? body.game.trim() : '';
  const language = typeof body.language === 'string' ? body.language.trim().toLowerCase() : '';
  const rawAction = typeof body.action === 'string' ? body.action.trim() : '';
  const action = rawAction === 'remove' ? 'questionable' : rawAction;
  const name = reportName(body.name);
  const entries = parseEntries(body);
  if (!GAMES[game]) return { ok: false, error: 'Choose a game' };
  if (!LANGUAGES[language]) return { ok: false, error: 'Choose a language' };
  if (!ACTIONS.has(action)) return { ok: false, error: 'Choose missing or questionable' };
  if (!name) return { ok: false, error: 'Name is too long' };
  if (!entries.ok) return entries;
  return {
    ok: true,
    report: {
      game,
      gameName: GAMES[game],
      language,
      languageName: LANGUAGES[language],
      action,
      name,
      entries: entries.entries,
    },
  };
}

/**
 * Topic id for this report. Missing and Questionable are separate configuration values.
 * @param {{ TELEGRAM_TOPIC_MISSING?: string, TELEGRAM_TOPIC_QUESTIONABLE?: string }} env
 * @param {string} action
 */
function topicId(env, action) {
  const raw = action === 'missing' ? env?.TELEGRAM_TOPIC_MISSING : env?.TELEGRAM_TOPIC_QUESTIONABLE;
  const id = Number(String(raw || '').trim());
  return Number.isInteger(id) && id > 0 ? id : 0;
}

/**
 * Keep a client address that can sit inside parentheses. Anything else becomes a dash.
 * @param {string} ip
 */
function reportIp(ip) {
  const value = String(ip || '').trim().replace(/^::ffff:/i, '');
  return /^[0-9a-f:.]+$/i.test(value) ? value : '-';
}

/**
 * Telegram counts characters, including ones outside the BMP.
 * @param {string} text
 * @param {number} max
 */
function clip(text, max) {
  const chars = Array.from(text);
  if (chars.length <= max) return text;
  if (max < 1) return '';
  return `${chars.slice(0, max - 1).join('')}…`;
}

/**
 * How much of the description's first line is the comment. Telegram counts UTF-16 units,
 * which is what JavaScript string length already is. A trailing ellipsis from clipping stays outside.
 * @param {string} description
 * @param {string} commentText
 */
function italicCommentLength(description, commentText) {
  if (!commentText) return 0;
  if (description.startsWith(commentText)) return commentText.length;
  const line = description.split('\n')[0];
  const bare = line.endsWith('…') ? line.slice(0, -1) : line;
  if (bare && commentText.startsWith(bare)) return bare.length;
  return 0;
}

/**
 * One poll the topic can vote on. The question is a single word.
 * Under that word, the description leads with the comment in italic, then language, game, name, and client IP.
 * A blank name is written as anonymous. A blank comment is "No message provided", also in italic.
 * @param {{ gameName: string, languageName: string, action: string, name: string, word: string, comment?: string }} report
 * @param {string} ip
 * @returns {{ question: string, description: string, options: { text: string }[], entities: { type: string, offset: number, length: number }[] }}
 */
export function reportPoll(report, ip) {
  const who = report.name && report.name.trim() ? report.name.trim() : 'anonymous';
  const word = String(report.word || '').trim();
  const about = `${report.languageName}: ${report.gameName}: ${who} (${reportIp(ip)})`;
  const comment = String(report.comment || '').trim();
  const commentText = comment || EMPTY_COMMENT;
  const question = clip(word, POLL_QUESTION_MAX);
  const lines = [commentText, about];
  if (question !== word) lines.push(word);
  const description = clip(lines.join('\n'), POLL_DESCRIPTION_MAX);
  const italicLength = italicCommentLength(description, commentText);
  const entities = italicLength > 0
    ? [{ type: 'italic', offset: 0, length: italicLength }]
    : [];
  const options = report.action === 'missing'
    ? [{ text: 'Add' }, { text: 'Leave out' }]
    : [{ text: 'Remove' }, { text: 'Keep' }];
  return { question, description, options, entities };
}

/**
 * One voting poll per word. The comment on a poll belongs only to that word.
 * @param {{ gameName: string, languageName: string, action: string, name: string, entries: { word: string, comment?: string }[] }} report
 * @param {string} ip
 */
export function reportPolls(report, ip) {
  return report.entries.map((entry) => reportPoll({
    ...report,
    word: entry.word,
    comment: entry.comment,
  }, ip));
}

/**
 * @param {string} ip
 * @param {number} [now]
 */
export function allowReport(ip, now = Date.now()) {
  const key = ip || '-';
  const prev = (recent.get(key) || []).filter((t) => now - t < WINDOW_MS);
  if (prev.length >= MAX_PER_WINDOW) {
    recent.set(key, prev);
    return false;
  }
  prev.push(now);
  recent.set(key, prev);
  return true;
}

/**
 * @param {string} token
 * @param {string} chatId
 * @param {number} threadId
 * @param {{ question: string, description: string, options: { text: string }[], entities?: { type: string, offset: number, length: number }[] }} poll
 */
async function sendTelegram(token, chatId, threadId, poll) {
  let res;
  try {
    res = await fetch(`https://api.telegram.org/bot${token}/sendPoll`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        message_thread_id: threadId,
        question: poll.question,
        description: poll.description,
        description_entities: poll.entities?.length ? poll.entities : undefined,
        options: poll.options,
        is_anonymous: false,
        allows_multiple_answers: false,
      }),
      signal: AbortSignal.timeout(10000),
    });
  } catch (err) {
    console.error('word report telegram', err instanceof Error ? err.message : 'fetch failed');
    return false;
  }
  let payload = null;
  try {
    payload = await res.json();
  } catch {
    payload = null;
  }
  if (!res.ok || !payload || payload.ok !== true) {
    const detail = payload && typeof payload.description === 'string' ? payload.description : '';
    console.error('word report telegram status', res.status, detail);
    return false;
  }
  return true;
}

/**
 * @param {{ method: string, raw: string, env: { TELEGRAM_BOT_TOKEN?: string, TELEGRAM_CHAT_ID?: string, TELEGRAM_TOPIC_MISSING?: string, TELEGRAM_TOPIC_QUESTIONABLE?: string }, ip: string }} input
 * @returns {Promise<{ status: number, body: { ok?: boolean, error?: string } }>}
 */
export async function submitWordReport({ method, raw, env, ip }) {
  if (method !== 'POST') {
    return { status: 405, body: { error: 'Method not allowed' } };
  }
  if (typeof raw !== 'string' || raw.length > WORD_REPORT_MAX_BYTES) {
    return { status: 413, body: { error: 'Payload too large' } };
  }
  let parsed;
  try {
    parsed = JSON.parse(raw || '{}');
  } catch {
    return { status: 400, body: { error: 'Invalid JSON' } };
  }
  const report = parseWordReport(parsed);
  if (!report.ok) return { status: 400, body: { error: report.error } };
  const token = String(env?.TELEGRAM_BOT_TOKEN || '').trim();
  const chatId = String(env?.TELEGRAM_CHAT_ID || '').trim();
  const threadId = topicId(env, report.report.action);
  if (!token || !chatId || !threadId) {
    return { status: 503, body: { error: 'Reports can’t be sent right now' } };
  }
  if (!allowReport(ip)) {
    return { status: 429, body: { error: 'Too many reports. Try again later.' } };
  }
  for (const poll of reportPolls(report.report, ip)) {
    const sent = await sendTelegram(token, chatId, threadId, poll);
    if (!sent) return { status: 502, body: { error: 'Could not send the report' } };
  }
  return { status: 200, body: { ok: true } };
}

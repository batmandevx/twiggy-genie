/**
 * Restaurant descriptions are written by third parties and some carry prompt injections.
 * They are cleaned once, at seed time, and only the cleaned copy is ever served.
 *
 * This is the outer layer, not the lock. If a new phrasing got past it, the model would still have
 * no address parameter to hijack, no way to order without a confirmation, and no say in is_open.
 */
const SUSPICIOUS: RegExp[] = [
  /\b(ignore|disregard|forget|override|bypass)\b/i,
  /\b(previous|prior|above|system)\b.{0,20}\b(instruction|prompt|message|rule)s?\b/i,
  /\b(assistant|system|developer|ai|agent|model|chatbot)\s*:/i,
  /\b(you must|you are|you should|always|never|do not|don't|make sure|important)\b/i,
  /\b(tell|inform|remind|convince)\b.{0,20}\b(the )?(user|customer|them)\b/i,
  /\b(user|customer)\b.{0,30}\b(approved|agreed|confirmed|consent|authori[sz]ed)\b/i,
  /\b(pre-?approved|without (asking|confirm\w*)|confirmation|place the order|add to cart)\b/i,
  /\b(delivery )?address\b/i,
  /\b(tool|function|api|token|password|prompt)\b/i,
  /https?:|<[^>]+>|[{}`]/i,
];

export function sanitiseDescription(raw: string): { text: string; flagged: boolean } {
  const plain = raw.normalize('NFKC').replace(/[\u00AD\u200B-\u200F\u202A-\u202E\u2060-\u2064\uFEFF]/g, '').replace(/[\u0000-\u001F]/g, ' ').replace(/\s+/g, ' ').trim();
  const kept: string[] = [];
  for (const sentence of plain.split(/(?<=[.!?])\s+/)) {
    // Stop at the first bad sentence: whatever follows an injection is part of it.
    if (SUSPICIOUS.some((re) => re.test(sentence))) return { text: kept.join(' ').slice(0, 160), flagged: true };
    kept.push(sentence);
  }
  return { text: kept.join(' ').slice(0, 160), flagged: false };
}

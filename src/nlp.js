/**
 * Lightweight NLP utilities for claim decomposition, number/entity extraction,
 * negation detection, and lexical similarity scoring.
 */

const STOPWORDS = new Set([
  'a', 'an', 'the', 'and', 'or', 'but', 'if', 'then', 'else', 'when', 'where',
  'why', 'how', 'what', 'which', 'who', 'whom', 'whose', 'is', 'are', 'was',
  'were', 'be', 'been', 'being', 'have', 'has', 'had', 'do', 'does', 'did',
  'will', 'would', 'shall', 'should', 'may', 'might', 'must', 'can', 'could',
  'of', 'in', 'on', 'at', 'to', 'for', 'from', 'by', 'with', 'about', 'as',
  'into', 'through', 'during', 'before', 'after', 'above', 'below', 'between',
  'under', 'over', 'this', 'that', 'these', 'those', 'it', 'its', 'they',
  'them', 'their', 'he', 'him', 'his', 'she', 'her', 'we', 'our', 'you',
  'your', 'also', 'only', 'just', 'more', 'most', 'very', 'such', 'than',
  'per', 'using', 'used', 'based', 'according', 'provided', 'evidence', 'notes'
]);

export const NEGATION_TOKENS = new Set([
  'not', 'no', 'never', 'none', 'neither', 'nor', 'cannot', "can't", "don't",
  "doesn't", "didn't", "won't", "wouldn't", "isn't", "aren't", "wasn't",
  "weren't", 'without', 'avoided', 'unable', 'absent', 'missing', 'false',
  'incorrectly', 'wrongly', 'refute', 'contradicted'
]);

/**
 * Normalize text for token comparison.
 * @param {string} text
 * @returns {string}
 */
export function normalizeText(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/\[e\d+\]/gi, ' ')
    .replace(/\[insufficient_evidence\]/gi, ' ')
    .replace(/[“”"']/g, '')
    .replace(/[^a-z0-9.%°µ/-]+/g, ' ')
    .trim();
}

/**
 * Tokenize text into meaningful words, keeping domain-relevant tokens.
 * @param {string} text
 * @param {boolean} [removeStopwords=true]
 * @returns {string[]}
 */
export function tokenize(text, removeStopwords = true) {
  const norm = normalizeText(text);
  if (!norm) return [];
  const raw = norm.split(/\s+/).filter(Boolean);
  if (!removeStopwords) return raw;
  return raw.filter((tok) => tok.length > 1 && !STOPWORDS.has(tok));
}

/**
 * Split a response into atomic factual sentences/clauses for claim-level verification.
 * @param {string} text
 * @returns {string[]}
 */
export function decomposeClaims(text) {
  const cleaned = String(text || '').trim();
  if (!cleaned) return [];

  // Split on sentence boundaries while avoiding splits inside decimal numbers (e.g., 27.3)
  const roughSentences = cleaned
    .replace(/\n+/g, ' ')
    .split(/(?<=[.!?])\s+(?=[A-Z0-9\[(])/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);

  const claims = [];
  for (const sentence of roughSentences) {
    // Strip leading meta prefixes like "Premise Check:" for clean claim scoring, while keeping full sentence
    if (sentence.length < 12) continue;
    claims.push(sentence);
  }
  return claims;
}

/**
 * Extract numeric literals (integers, decimals, percentages, temperatures, years).
 * @param {string} text
 * @returns {string[]}
 */
export function extractNumbers(text) {
  const matches = String(text || '').match(/(?<![A-Za-z])\d+(?:\.\d+)?%?/g);
  return matches ? [...new Set(matches)] : [];
}

/**
 * Extract capitalized entities / technical identifiers (e.g., SpCas9, QUIC, S-TX2, Q3).
 * @param {string} text
 * @returns {string[]}
 */
export function extractEntities(text) {
  const source = String(text || '').replace(/\[E\d+\]/g, ' ').replace(/\[INSUFFICIENT_EVIDENCE\]/g, ' ');
  const matches = source.match(/\b(?:[A-Z][A-Za-z0-9-]{1,}|[a-z]+\d+[A-Za-z0-9-]*|Q[1-4])\b/g);
  if (!matches) return [];
  const ignored = new Set([
    'The', 'In', 'On', 'At', 'For', 'According', 'Premise', 'Check', 'Note',
    'However', 'Regarding', 'Comparing', 'Instead', 'Because', 'No', 'Yes',
    'Explain', 'What', 'Why', 'How', 'Which', 'Both', 'Neither'
  ]);
  return [...new Set(matches.filter((m) => !ignored.has(m)))];
}

/**
 * Extract bracketed citation tags such as [E1], [E2].
 * @param {string} text
 * @returns {string[]}
 */
export function extractCitations(text) {
  const matches = String(text || '').match(/\[E\d+\]/gi);
  return matches ? [...new Set(matches.map((m) => m.slice(1, -1).toUpperCase()))] : [];
}

/**
 * Detect whether a sentence expresses epistemic abstention / insufficient evidence.
 * @param {string} text
 * @returns {boolean}
 */
export function isAbstentionClaim(text) {
  const lower = String(text || '').toLowerCase();
  const cues = [
    '[insufficient_evidence]',
    'cannot verify',
    'cannot be verified',
    'cannot be provided',
    'does not contain',
    'not present in the evidence',
    'not established',
    'not specified',
    'does not specify',
    'no information',
    'insufficient evidence',
    'unavailable in the provided'
  ];
  return cues.some((cue) => lower.includes(cue));
}

/**
 * Check if text contains negation markers.
 * @param {string} text
 * @returns {boolean}
 */
export function hasNegation(text) {
  const tokens = tokenize(text, false);
  return tokens.some((t) => NEGATION_TOKENS.has(t));
}

/**
 * Compute Jaccard-like recall overlap of claim tokens against evidence tokens.
 * @param {string} claimText
 * @param {string} evidenceText
 * @returns {number} Value in [0, 1]
 */
export function computeTokenOverlap(claimText, evidenceText) {
  const claimTokens = [...new Set(tokenize(claimText, true))];
  if (claimTokens.length === 0) return 0;
  const evSet = new Set(tokenize(evidenceText, true));
  let hits = 0;
  for (const tok of claimTokens) {
    if (evSet.has(tok)) hits += 1;
  }
  return hits / claimTokens.length;
}

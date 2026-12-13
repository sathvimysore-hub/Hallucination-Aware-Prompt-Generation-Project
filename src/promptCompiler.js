import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEMPLATES_PATH = join(__dirname, '..', 'prompts', 'templates.json');
const TEMPLATES = JSON.parse(readFileSync(TEMPLATES_PATH, 'utf8'));

/**
 * List available prompt engineering strategies.
 * @returns {Array<object>}
 */
export function getStrategies() {
  return Object.values(TEMPLATES.strategies);
}

/**
 * Compile both Baseline Naive Prompt and Hallucination-Aware Evidence Prompt.
 *
 * @param {{
 *   query: string,
 *   evidence: Array<{id: string, source?: string, text: string}>,
 *   riskProfile: ReturnType<import('./riskProfiler.js').profileHallucinationRisk>,
 *   strategyId?: string
 * }} params
 */
export function compilePrompts({ query, evidence = [], riskProfile, strategyId }) {
  const chosenId =
    strategyId && strategyId !== 'auto' && TEMPLATES.strategies[strategyId]
      ? strategyId
      : riskProfile.recommendedStrategy;

  const strategy = TEMPLATES.strategies[chosenId] || TEMPLATES.strategies.evidence_cot;

  const formattedEvidence =
    evidence.length > 0
      ? evidence
          .map((ev) => `[${ev.id}] (${ev.source || 'Source'}): ${ev.text}`)
          .join('\n')
      : '[NO_EVIDENCE_PROVIDED]';

  const riskBanner =
    riskProfile.signals.length > 0
      ? riskProfile.signals.map((s) => `- ${s.label} (+${s.weight}): ${s.detail}`).join('\n')
      : '- Standard grounding risk.';

  const baselinePrompt = {
    name: TEMPLATES.baselineNaiveTemplate.name,
    systemPrompt: TEMPLATES.baselineNaiveTemplate.systemPrompt,
    userPrompt: `Context:\n${formattedEvidence}\n\nQuestion: ${query}`,
    fullText: `[SYSTEM]\n${TEMPLATES.baselineNaiveTemplate.systemPrompt}\n\n[USER]\nContext:\n${formattedEvidence}\n\nQuestion: ${query}`
  };

  const awareSystem = [
    strategy.systemPrompt,
    '',
    `RISK PROFILE: ${riskProfile.riskLevel} (${riskProfile.riskScore}/100)`,
    'DETECTED RISK SIGNALS:',
    riskBanner,
    '',
    'MANDATORY VERIFICATION CONSTRAINTS:',
    ...strategy.constraints.map((c, idx) => `${idx + 1}. ${c}`)
  ].join('\n');

  const awareUser = [
    'EVIDENCE PASSAGES (Ground Truth Corpus):',
    formattedEvidence,
    '',
    'USER QUERY:',
    query,
    '',
    'OUTPUT PROTOCOL:',
    '- Anchor every factual claim with [E#].',
    '- If a presupposition in the query conflicts with [E#], explicitly start with "Premise Check:".',
    '- For any requested fact missing from [E#], state [INSUFFICIENT_EVIDENCE] instead of guessing.'
  ].join('\n');

  const awarePrompt = {
    strategyId: strategy.id,
    strategyName: strategy.name,
    strategyDescription: strategy.description,
    systemPrompt: awareSystem,
    userPrompt: awareUser,
    fullText: `[SYSTEM]\n${awareSystem}\n\n[USER]\n${awareUser}`,
    estimatedTokens: Math.ceil((awareSystem.length + awareUser.length) / 4),
    constraintCount: strategy.constraints.length + 3
  };

  return {
    baselinePrompt,
    awarePrompt
  };
}

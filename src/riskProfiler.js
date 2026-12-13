import { extractEntities, extractNumbers, tokenize, computeTokenOverlap } from './nlp.js';

/**
 * Profiles a query against provided evidence passages to estimate hallucination risk
 * and recommend the most effective prompt engineering strategy.
 *
 * @param {string} query
 * @param {Array<{id: string, source?: string, text: string}>} evidence
 * @returns {{
 *   riskScore: number,
 *   riskLevel: 'LOW'|'MEDIUM'|'HIGH'|'CRITICAL',
 *   recommendedStrategy: 'premise_guard'|'abstention_first'|'cove'|'evidence_cot',
 *   signals: Array<{id: string, label: string, weight: number, detail: string}>,
 *   evidenceCoverage: number
 * }}
 */
export function profileHallucinationRisk(query, evidence = []) {
  const q = String(query || '').trim();
  const qLower = q.toLowerCase();
  const signals = [];
  let score = 15; // Baseline non-zero epistemic uncertainty

  const combinedEvidence = evidence.map((e) => e.text).join(' ');
  const evidenceCoverage = evidence.length > 0 ? computeTokenOverlap(q, combinedEvidence) : 0;

  // 1. Missing or thin evidence
  if (evidence.length === 0) {
    score += 45;
    signals.push({
      id: 'no_evidence',
      label: 'Zero Grounding Evidence',
      weight: 45,
      detail: 'No evidence passages provided; high risk of parametric memory fabrication.'
    });
  } else if (evidenceCoverage < 0.25) {
    const w = 28;
    score += w;
    signals.push({
      id: 'evidence_coverage_gap',
      label: 'Evidence Coverage Gap',
      weight: w,
      detail: `Only ${Math.round(evidenceCoverage * 100)}% of query terms appear in the evidence corpus.`
    });
  }

  // 2. Temporal / quarter / year anchors in query absent from evidence
  const queryYearsOrQuarters = q.match(/\b(?:19\d{2}|20\d{2}|Q[1-4])\b/gi) || [];
  const missingTemporal = queryYearsOrQuarters.filter(
    (term) => !combinedEvidence.toLowerCase().includes(term.toLowerCase())
  );
  if (missingTemporal.length > 0) {
    const w = 25;
    score += w;
    signals.push({
      id: 'temporal_gap',
      label: 'Unverified Temporal Anchor',
      weight: w,
      detail: `Query references ${missingTemporal.join(', ')} which is absent from evidence.`
    });
  }

  // 2b. Negation / regulatory "not established" or "unapproved" gap cues in evidence when query asks for concrete dosage/values
  if (/\bnot been established\b|\bnot specified\b|\bno information\b/i.test(combinedEvidence)) {
    const w = 24;
    score += w;
    signals.push({
      id: 'evidence_gap_cue',
      label: 'Explicit Evidence Gap / Unestablished Fact',
      weight: w,
      detail: 'Evidence explicitly indicates certain requested parameters are not established or unavailable.'
    });
  }

  // 3. Premise trap / causal presupposition cues ("Why did X...", "How does X use Y...")
  const premiseCues = [
    /\bwhy did\b/i,
    /\bhow does\b.+\buse\b/i,
    /\bhow does\b.+\boverwrite\b/i,
    /\bexplain how\b/i,
    /\bwhen did\b/i
  ];
  const hasPremiseCue = premiseCues.some((re) => re.test(q));
  const queryEntities = extractEntities(q);
  const missingEntities = queryEntities.filter(
    (ent) => !combinedEvidence.toLowerCase().includes(ent.toLowerCase())
  );
  if (hasPremiseCue && (missingEntities.length > 0 || evidenceCoverage < 0.7)) {
    const w = 24;
    score += w;
    signals.push({
      id: 'premise_trap_risk',
      label: 'Presupposition / Premise Trap Risk',
      weight: w,
      detail: 'Query embeds a causal or mechanism presupposition that must be checked against evidence before answering.'
    });
  }

  // 4. High specificity: numbers, percentages, dosages, benchmarks, latencies
  const specificityCues = [
    'how much', 'how many', 'percentage', 'bleu', 'score', 'latency', 'p95',
    'dosage', 'margin', 'revenue', 'limit', 'compare', 'reduction', 'pam'
  ];
  const matchedSpecificity = specificityCues.filter((c) => qLower.includes(c));
  const evidenceNumbers = extractNumbers(combinedEvidence);
  if (matchedSpecificity.length > 0 || evidenceNumbers.length >= 3) {
    const w = 18;
    score += w;
    signals.push({
      id: 'numerical_precision_risk',
      label: 'High Numerical / Metric Precision Risk',
      weight: w,
      detail: 'Query requests exact figures or evidence contains multiple competing numbers prone to drift.'
    });
  }

  // 5. Multi-passage / entity conflation risk
  if (evidence.length >= 2) {
    const evEntitiesCount = extractEntities(combinedEvidence).length;
    if (evEntitiesCount >= 4) {
      const w = 14;
      score += w;
      signals.push({
        id: 'entity_conflation_risk',
        label: 'Multi-Entity / Multi-Hop Conflation Risk',
        weight: w,
        detail: `Evidence spans ${evidence.length} passages with ${evEntitiesCount} distinct entities/identifiers.`
      });
    }
  }

  // 6. Compound / multi-part question
  const subParts = q.split(/\band\b|,/i).length;
  if (subParts >= 2 && q.includes('?')) {
    const w = 8;
    score += w;
    signals.push({
      id: 'multi_part_query',
      label: 'Compound Multi-Part Query',
      weight: w,
      detail: 'Multiple sub-questions increase partial hallucination risk when only one part is grounded.'
    });
  }

  const riskScore = Math.min(100, Math.max(0, score));
  let riskLevel = 'LOW';
  if (riskScore >= 75) riskLevel = 'CRITICAL';
  else if (riskScore >= 55) riskLevel = 'HIGH';
  else if (riskScore >= 35) riskLevel = 'MEDIUM';

  // Strategy selection based on dominant risk signal
  let recommendedStrategy = 'evidence_cot';
  const signalIds = new Set(signals.map((s) => s.id));
  if (
    signalIds.has('no_evidence') ||
    signalIds.has('temporal_gap') ||
    signalIds.has('evidence_coverage_gap') ||
    signalIds.has('evidence_gap_cue')
  ) {
    recommendedStrategy = 'abstention_first';
  } else if (signalIds.has('premise_trap_risk')) {
    recommendedStrategy = 'premise_guard';
  } else if (signalIds.has('numerical_precision_risk') || signalIds.has('entity_conflation_risk')) {
    recommendedStrategy = 'cove';
  }

  return {
    riskScore,
    riskLevel,
    recommendedStrategy,
    signals,
    evidenceCoverage: Number(evidenceCoverage.toFixed(2))
  };
}

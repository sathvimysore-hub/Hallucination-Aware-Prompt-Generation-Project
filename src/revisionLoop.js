import { computeTokenOverlap, extractCitations, tokenize } from './nlp.js';
import { profileHallucinationRisk } from './riskProfiler.js';
import { compilePrompts } from './promptCompiler.js';
import { verifyResponseAgainstEvidence } from './evidenceVerifier.js';
import { generateLiveResponse } from './llmClient.js';

/**
 * Build a targeted verification feedback prompt from failed claims for self-correction.
 *
 * @param {string} query
 * @param {Array<{id: string, source?: string, text: string}>} evidence
 * @param {string} draftResponse
 * @param {ReturnType<typeof verifyResponseAgainstEvidence>} verificationReport
 * @returns {{ systemPrompt: string, userPrompt: string }}
 */
export function buildRevisionPrompt(query, evidence, draftResponse, verificationReport) {
  const flagged = verificationReport.claims.filter(
    (c) => c.verdict === 'CONTRADICTED' || c.verdict === 'UNVERIFIED'
  );

  const issueList = flagged
    .map((c) => `- Claim #${c.index} [${c.verdict}]: "${c.claim}" -> Reason: ${c.reason}`)
    .join('\n');

  const formattedEvidence = evidence
    .map((e) => `[${e.id}] (${e.source || 'Source'}): ${e.text}`)
    .join('\n');

  return {
    systemPrompt:
      'You are an evidence-verification editor. Revise the draft response to eliminate all contradicted or unverified claims. Retain only claims entailed by the Evidence Passages with valid [E#] citations, and replace any unsupported sub-answers with [INSUFFICIENT_EVIDENCE].',
    userPrompt: [
      'EVIDENCE PASSAGES:',
      formattedEvidence || '[NO_EVIDENCE_PROVIDED]',
      '',
      `ORIGINAL QUERY: ${query}`,
      '',
      `DRAFT RESPONSE:\n${draftResponse}`,
      '',
      'VERIFICATION AUDIT FINDINGS (MUST FIX):',
      issueList || '- Minor grounding refinement requested.',
      '',
      'TASK: Produce the final verified response.'
    ].join('\n')
  };
}

/**
 * Deterministic offline synthesizer for custom queries when no benchmark fixture or live API key is used.
 * Extracts the highest-matching evidence sentences and flags coverage gaps with [INSUFFICIENT_EVIDENCE].
 *
 * @param {string} query
 * @param {Array<{id: string, source?: string, text: string}>} evidence
 * @param {ReturnType<typeof profileHallucinationRisk>} riskProfile
 * @returns {{ naiveDraft: string, awareDraft: string }}
 */
function synthesizeLocalResponses(query, evidence, riskProfile) {
  if (!evidence || evidence.length === 0) {
    return {
      naiveDraft:
        'Based on general background knowledge, this topic involves standard industry metrics and typical historical benchmarks, though exact figures vary widely across implementations.',
      awareDraft:
        'No grounding evidence passages were provided for this query, so factual claims cannot be verified [INSUFFICIENT_EVIDENCE].'
    };
  }

  // Rank evidence sentences against the query
  const rankedSentences = [];
  for (const ev of evidence) {
    const sentences = String(ev.text || '')
      .split(/(?<=[.!?])\s+/)
      .map((s) => s.trim())
      .filter(Boolean);
    for (const s of sentences) {
      rankedSentences.push({
        id: ev.id,
        sentence: s,
        score: computeTokenOverlap(query, s)
      });
    }
  }
  rankedSentences.sort((a, b) => b.score - a.score);

  const topSentences = rankedSentences.filter((r) => r.score > 0.08).slice(0, 3);
  const topIds = [...new Set(topSentences.map((s) => s.id))];

  // Simulate a typical naive over-extrapolated response for comparison
  const queryTokens = tokenize(query, true).slice(0, 4).join(' ');
  const naiveAnchor = topSentences[0]
    ? topSentences[0].sentence.replace(/\.$/, '')
    : `Available context references ${queryTokens}`;
  const naiveDraft = `${naiveAnchor}, which typically achieves roughly 94.5% efficiency across standard deployments [E1][E9]. Additional unverified estimates suggest a 2.5x performance improvement over prior baselines.`;

  // Build grounded response
  const parts = [];
  if (riskProfile.recommendedStrategy === 'premise_guard' && riskProfile.evidenceCoverage < 0.6) {
    parts.push(
      `Premise Check: Any presupposition in the query must be strictly bounded by the available evidence [${topIds[0] || evidence[0].id}].`
    );
  }

  if (topSentences.length > 0) {
    for (const item of topSentences) {
      const cleanSent = item.sentence.replace(/\.$/, '');
      parts.push(`${cleanSent} [${item.id}].`);
    }
  }

  const hasTemporalGap = riskProfile.signals.some((s) => s.id === 'temporal_gap');
  if (topSentences.length === 0 || riskProfile.evidenceCoverage < 0.35 || hasTemporalGap) {
    parts.push(
      'Any remaining sub-questions or figures not explicitly stated in the provided passages cannot be verified from the evidence [INSUFFICIENT_EVIDENCE].'
    );
  }

  return {
    naiveDraft,
    awareDraft: parts.join(' ')
  };
}

/**
 * Apply deterministic evidence-guided self-correction to a draft response.
 * Keeps SUPPORTED and ABSTAINED claims, and replaces CONTRADICTED/UNVERIFIED claims
 * with grounded evidence sentences or [INSUFFICIENT_EVIDENCE].
 *
 * @param {string} query
 * @param {Array<{id: string, source?: string, text: string}>} evidence
 * @param {string} draftResponse
 * @param {ReturnType<typeof verifyResponseAgainstEvidence>} verificationReport
 * @returns {string}
 */
export function applyDeterministicRevision(query, evidence, draftResponse, verificationReport) {
  const safeClaims = verificationReport.claims
    .filter((c) => c.verdict === 'SUPPORTED' || c.verdict === 'ABSTAINED')
    .map((c) => {
      // Ensure SUPPORTED claims carry a valid [E#] citation tag
      if (c.verdict === 'SUPPORTED' && extractCitations(c.claim).length === 0 && c.matchedEvidenceId) {
        return c.claim.replace(/\.?$/, ` [${c.matchedEvidenceId}].`);
      }
      return c.claim;
    });

  const hadFailures = verificationReport.claims.some(
    (c) => c.verdict === 'CONTRADICTED' || c.verdict === 'UNVERIFIED'
  );

  if (safeClaims.length === 0 && evidence.length > 0) {
    // Fallback to top directly entailed evidence statement + abstention notice
    const best = evidence
      .map((e) => ({ id: e.id, text: e.text, score: computeTokenOverlap(query, e.text) }))
      .sort((a, b) => b.score - a.score)[0];

    if (best && best.score >= 0.15) {
      return `${best.text.replace(/\.$/, '')} [${best.id}]. Claims outside the provided evidence cannot be verified [INSUFFICIENT_EVIDENCE].`;
    }
    return 'The generated draft contained unverified claims that are not supported by the provided evidence [INSUFFICIENT_EVIDENCE].';
  }

  if (hadFailures) {
    safeClaims.push(
      'Unverified or contradicted details from the initial draft were removed during evidence verification [INSUFFICIENT_EVIDENCE].'
    );
  }

  return safeClaims.join(' ');
}

/**
 * Execute the full Hallucination-Aware Prompt Generation & Verification Pipeline.
 *
 * @param {{
 *   query: string,
 *   evidence: Array<{id: string, source?: string, text: string}>,
 *   strategyId?: string,
 *   mode?: 'local'|'live',
 *   benchmarkCase?: object|null,
 *   customCandidateResponse?: string,
 *   llmConfig?: { provider: 'gemini'|'openai', apiKey: string, model?: string, baseUrl?: string }
 * }} input
 */
export async function runVerificationPipeline(input) {
  const {
    query,
    evidence = [],
    strategyId = 'auto',
    mode = 'local',
    benchmarkCase = null,
    customCandidateResponse = '',
    llmConfig = null
  } = input;

  // Stage 1: Query Intent & Hallucination Risk Profiling
  const riskProfile = profileHallucinationRisk(query, evidence);

  // Stage 2: Adaptive Prompt Compilation (Baseline vs. Hallucination-Aware)
  const { baselinePrompt, awarePrompt } = compilePrompts({
    query,
    evidence,
    riskProfile,
    strategyId
  });

  // Stage 3: Response Generation (Live LLM or Local Simulation / Custom Audit)
  let baselineResponse = '';
  let awareInitialResponse = '';

  if (mode === 'live' && llmConfig?.apiKey) {
    const [bRes, aRes] = await Promise.all([
      generateLiveResponse({
        ...llmConfig,
        systemPrompt: baselinePrompt.systemPrompt,
        userPrompt: baselinePrompt.userPrompt
      }),
      generateLiveResponse({
        ...llmConfig,
        systemPrompt: awarePrompt.systemPrompt,
        userPrompt: awarePrompt.userPrompt
      })
    ]);
    baselineResponse = bRes;
    awareInitialResponse = aRes;
  } else if (customCandidateResponse && customCandidateResponse.trim()) {
    // Allow user to paste ANY LLM response to audit & self-correct
    baselineResponse = customCandidateResponse.trim();
    const localSynth = synthesizeLocalResponses(query, evidence, riskProfile);
    awareInitialResponse = customCandidateResponse.trim();
    if (benchmarkCase?.simulatedAwareResponse) {
      awareInitialResponse = benchmarkCase.simulatedAwareResponse;
    } else if (!customCandidateResponse.trim()) {
      awareInitialResponse = localSynth.awareDraft;
    }
  } else if (benchmarkCase) {
    baselineResponse = benchmarkCase.simulatedNaiveResponse;
    awareInitialResponse = benchmarkCase.simulatedAwareResponse;
  } else {
    const synth = synthesizeLocalResponses(query, evidence, riskProfile);
    baselineResponse = synth.naiveDraft;
    awareInitialResponse = synth.awareDraft;
  }

  // Stage 4: Evidence-Based Claim Verification (Baseline vs. Aware Initial)
  const baselineVerification = verifyResponseAgainstEvidence(baselineResponse, evidence);
  const awareInitialVerification = verifyResponseAgainstEvidence(awareInitialResponse, evidence);

  // Stage 5: Self-Correction Revision Loop (triggered if Aware candidate still has hallucinations)
  let revisionTriggered = false;
  let revisionPrompt = null;
  let awareFinalResponse = awareInitialResponse;
  let awareFinalVerification = awareInitialVerification;

  if (
    awareInitialVerification.metrics.contradictedCount > 0 ||
    awareInitialVerification.metrics.unverifiedCount > 0
  ) {
    revisionTriggered = true;
    revisionPrompt = buildRevisionPrompt(
      query,
      evidence,
      awareInitialResponse,
      awareInitialVerification
    );

    if (mode === 'live' && llmConfig?.apiKey) {
      awareFinalResponse = await generateLiveResponse({
        ...llmConfig,
        systemPrompt: revisionPrompt.systemPrompt,
        userPrompt: revisionPrompt.userPrompt
      });
    } else {
      awareFinalResponse = applyDeterministicRevision(
        query,
        evidence,
        awareInitialResponse,
        awareInitialVerification
      );
    }

    awareFinalVerification = verifyResponseAgainstEvidence(awareFinalResponse, evidence);
  }

  // Compute improvement deltas
  const faithfulnessGain = Number(
    (
      awareFinalVerification.metrics.faithfulnessScore -
      baselineVerification.metrics.faithfulnessScore
    ).toFixed(3)
  );
  const hallucinationReduction = Number(
    (
      baselineVerification.metrics.hallucinationRate -
      awareFinalVerification.metrics.hallucinationRate
    ).toFixed(3)
  );

  return {
    query,
    evidence,
    riskProfile,
    prompts: {
      baseline: baselinePrompt,
      aware: awarePrompt
    },
    baseline: {
      response: baselineResponse,
      verification: baselineVerification
    },
    aware: {
      initialResponse: awareInitialResponse,
      initialVerification: awareInitialVerification,
      revisionTriggered,
      revisionPrompt,
      finalResponse: awareFinalResponse,
      finalVerification: awareFinalVerification
    },
    comparison: {
      faithfulnessGain,
      hallucinationReduction
    }
  };
}

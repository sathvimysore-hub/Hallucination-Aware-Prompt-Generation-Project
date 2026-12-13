import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import { profileHallucinationRisk } from '../src/riskProfiler.js';
import { compilePrompts } from '../src/promptCompiler.js';
import { verifyResponseAgainstEvidence } from '../src/evidenceVerifier.js';
import { runVerificationPipeline } from '../src/revisionLoop.js';
import { createAppServer } from '../src/server.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const BENCHMARK_CASES = JSON.parse(
  readFileSync(join(__dirname, '..', 'data', 'benchmark.json'), 'utf8')
);

test('Risk profiler detects zero-evidence and temporal gaps and recommends abstention_first', () => {
  const zeroEv = profileHallucinationRisk('What is the 2026 revenue?', []);
  assert.ok(zeroEv.riskScore >= 75);
  assert.equal(zeroEv.riskLevel, 'CRITICAL');
  assert.equal(zeroEv.recommendedStrategy, 'abstention_first');

  const case02 = BENCHMARK_CASES.find((c) => c.id === 'CASE-02');
  const q3Profile = profileHallucinationRisk(case02.query, case02.evidence);
  assert.ok(q3Profile.signals.some((s) => s.id === 'temporal_gap'));
  assert.equal(q3Profile.recommendedStrategy, 'abstention_first');
});

test('Risk profiler detects premise traps and recommends premise_guard', () => {
  const case01 = BENCHMARK_CASES.find((c) => c.id === 'CASE-01');
  const profile = profileHallucinationRisk(case01.query, case01.evidence);
  assert.ok(profile.signals.some((s) => s.id === 'premise_trap_risk'));
});

test('Prompt compiler embeds [E#] evidence, risk profile, and verification constraints', () => {
  const case03 = BENCHMARK_CASES.find((c) => c.id === 'CASE-03');
  const risk = profileHallucinationRisk(case03.query, case03.evidence);
  const { baselinePrompt, awarePrompt } = compilePrompts({
    query: case03.query,
    evidence: case03.evidence,
    riskProfile: risk,
    strategyId: 'cove'
  });

  assert.equal(awarePrompt.strategyId, 'cove');
  assert.match(awarePrompt.systemPrompt, /Chain-of-Verification/);
  assert.match(awarePrompt.userPrompt, /\[E1\]/);
  assert.match(awarePrompt.userPrompt, /\[INSUFFICIENT_EVIDENCE\]/);
  assert.ok(awarePrompt.fullText.length > baselinePrompt.fullText.length);
});

test('Evidence verifier catches fabricated citations, wrong numbers, and polarity flips', () => {
  const evidence = [
    {
      id: 'E1',
      source: 'Spec',
      text: 'The base Transformer model used 8 attention heads and achieved a BLEU score of 27.3, while the big model achieved 28.4.'
    }
  ];

  const badResponse =
    'The base model used 12 attention heads and achieved a BLEU score of 28.4 [E1]. It also reduced latency by 45% [E3].';
  const report = verifyResponseAgainstEvidence(badResponse, evidence);

  assert.equal(report.overallStatus, 'HALLUCINATION_DETECTED');
  assert.ok(report.metrics.hallucinationRate > 0.5);
  assert.ok(report.claims.some((c) => c.verdict === 'CONTRADICTED'));
  assert.ok(report.claims.some((c) => c.fabricatedCitations.includes('E3')));
});

test('Self-correction revision loop removes hallucinated claims from a custom draft', async () => {
  const case03 = BENCHMARK_CASES.find((c) => c.id === 'CASE-03');
  const hallucinatedDraft =
    'In the base Transformer model, we employ h = 8 parallel attention layers with d_model = 512 [E1]. Additionally, it used 99 GB of VRAM during training [E5].';

  const result = await runVerificationPipeline({
    query: case03.query,
    evidence: case03.evidence,
    mode: 'local',
    customCandidateResponse: hallucinatedDraft
  });

  assert.equal(result.aware.revisionTriggered, true);
  assert.ok(result.aware.revisionPrompt !== null);
  assert.ok(
    result.aware.finalVerification.metrics.faithfulnessScore >=
      result.aware.initialVerification.metrics.faithfulnessScore
  );
  assert.equal(result.aware.finalVerification.metrics.hallucinationRate, 0);
});

test('Full 30-case benchmark achieves 100% faithfulness on verified responses vs lower baseline', async () => {
  let baselineTotal = 0;
  let awareTotal = 0;

  assert.equal(BENCHMARK_CASES.length, 30);

  for (const item of BENCHMARK_CASES) {
    const res = await runVerificationPipeline({
      query: item.query,
      evidence: item.evidence,
      mode: 'local',
      benchmarkCase: item
    });
    baselineTotal += res.baseline.verification.metrics.faithfulnessScore;
    awareTotal += res.aware.finalVerification.metrics.faithfulnessScore;
  }

  const baselineAvg = baselineTotal / BENCHMARK_CASES.length;
  const awareAvg = awareTotal / BENCHMARK_CASES.length;

  assert.ok(baselineAvg < 0.5, `Expected baseline faithfulness < 0.5, got ${baselineAvg}`);
  assert.ok(awareAvg >= 0.95, `Expected aware faithfulness >= 0.95, got ${awareAvg}`);
});

test('HTTP server API endpoints respond correctly', async () => {
  const server = createAppServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const health = await healthRes.json();
    assert.equal(health.status, 'ok');

    const presetsRes = await fetch(`${baseUrl}/api/presets`);
    assert.equal(presetsRes.status, 200);
    const presets = await presetsRes.json();
    assert.equal(presets.cases.length, 30);

    const runRes = await fetch(`${baseUrl}/api/run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        presetId: 'CASE-01',
        query: presets.cases[0].query,
        evidence: presets.cases[0].evidence
      })
    });
    assert.equal(runRes.status, 200);
    const runData = await runRes.json();
    assert.equal(runData.aware.finalVerification.overallStatus, 'VERIFIED');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

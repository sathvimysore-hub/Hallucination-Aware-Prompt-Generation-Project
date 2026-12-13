import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { runVerificationPipeline } from '../src/revisionLoop.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const BENCHMARK_PATH = join(__dirname, '..', 'data', 'benchmark.json');

async function main() {
  const cases = JSON.parse(readFileSync(BENCHMARK_PATH, 'utf8'));
  const rows = [];

  for (const item of cases) {
    const out = await runVerificationPipeline({
      query: item.query,
      evidence: item.evidence,
      strategyId: 'auto',
      mode: 'local',
      benchmarkCase: item
    });

    rows.push({
      ID: item.id,
      Category: item.category,
      Risk: `${out.riskProfile.riskScore} (${out.riskProfile.riskLevel})`,
      Strategy: out.prompts.aware.strategyId,
      BaseFaith: `${Math.round(out.baseline.verification.metrics.faithfulnessScore * 100)}%`,
      AwareFaith: `${Math.round(out.aware.finalVerification.metrics.faithfulnessScore * 100)}%`,
      BaseHalluc: `${Math.round(out.baseline.verification.metrics.hallucinationRate * 100)}%`,
      AwareHalluc: `${Math.round(out.aware.finalVerification.metrics.hallucinationRate * 100)}%`,
      CitationPrec: `${Math.round(out.aware.finalVerification.metrics.citationPrecision * 100)}%`,
      _raw: out
    });
  }

  console.log(`\n=== Hallucination-Aware Prompting Benchmark (${cases.length} Cases) ===\n`);
  console.table(
    rows.map(({ _raw, ...display }) => display)
  );

  const n = rows.length || 1;
  const avg = (fn) => ((rows.reduce((s, r) => s + fn(r._raw), 0) / n) * 100).toFixed(1);

  console.log('--- Aggregate Summary ---');
  console.log(`Baseline Avg Faithfulness    : ${avg((o) => o.baseline.verification.metrics.faithfulnessScore)}%`);
  console.log(`Verified Avg Faithfulness    : ${avg((o) => o.aware.finalVerification.metrics.faithfulnessScore)}%`);
  console.log(`Baseline Avg Hallucination   : ${avg((o) => o.baseline.verification.metrics.hallucinationRate)}%`);
  console.log(`Verified Avg Hallucination   : ${avg((o) => o.aware.finalVerification.metrics.hallucinationRate)}%`);
  console.log(`Baseline Citation Precision  : ${avg((o) => o.baseline.verification.metrics.citationPrecision)}%`);
  console.log(`Verified Citation Precision  : ${avg((o) => o.aware.finalVerification.metrics.citationPrecision)}%`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

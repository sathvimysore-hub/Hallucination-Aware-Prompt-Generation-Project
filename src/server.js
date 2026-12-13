import http from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, extname, join } from 'node:path';
import { getStrategies } from './promptCompiler.js';
import { runVerificationPipeline } from './revisionLoop.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = join(__dirname, '..');
const PUBLIC_DIR = join(ROOT_DIR, 'public');
const BENCHMARK_PATH = join(ROOT_DIR, 'data', 'benchmark.json');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml'
};

function loadBenchmarkCases() {
  return JSON.parse(readFileSync(BENCHMARK_PATH, 'utf8'));
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body)
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 1024 * 1024) {
        reject(new Error('Request payload too large.'));
      }
    });
    req.on('end', () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(new Error('Invalid JSON payload.'));
      }
    });
    req.on('error', reject);
  });
}

async function runFullBenchmark() {
  const cases = loadBenchmarkCases();
  const results = [];

  for (const item of cases) {
    const output = await runVerificationPipeline({
      query: item.query,
      evidence: item.evidence,
      strategyId: 'auto',
      mode: 'local',
      benchmarkCase: item
    });

    results.push({
      id: item.id,
      category: item.category,
      title: item.title,
      riskScore: output.riskProfile.riskScore,
      riskLevel: output.riskProfile.riskLevel,
      strategyUsed: output.prompts.aware.strategyId,
      baselineMetrics: output.baseline.verification.metrics,
      awareMetrics: output.aware.finalVerification.metrics,
      faithfulnessGain: output.comparison.faithfulnessGain,
      hallucinationReduction: output.comparison.hallucinationReduction
    });
  }

  const count = results.length || 1;
  const avg = (getter) =>
    Number((results.reduce((sum, r) => sum + getter(r), 0) / count).toFixed(3));

  const summary = {
    totalCases: results.length,
    baselineAvgFaithfulness: avg((r) => r.baselineMetrics.faithfulnessScore),
    awareAvgFaithfulness: avg((r) => r.awareMetrics.faithfulnessScore),
    baselineAvgHallucinationRate: avg((r) => r.baselineMetrics.hallucinationRate),
    awareAvgHallucinationRate: avg((r) => r.awareMetrics.hallucinationRate),
    baselineAvgCitationPrecision: avg((r) => r.baselineMetrics.citationPrecision),
    awareAvgCitationPrecision: avg((r) => r.awareMetrics.citationPrecision)
  };

  return { summary, results };
}

export function createAppServer() {
  return http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const pathname = url.pathname;

    try {
      if (req.method === 'GET' && pathname === '/api/health') {
        return sendJson(res, 200, { status: 'ok', service: 'hallucination-aware-prompting' });
      }

      if (req.method === 'GET' && pathname === '/api/presets') {
        return sendJson(res, 200, {
          cases: loadBenchmarkCases(),
          strategies: getStrategies()
        });
      }

      if (req.method === 'POST' && pathname === '/api/run') {
        const body = await readJsonBody(req);
        if (!body.query || !String(body.query).trim()) {
          return sendJson(res, 400, { error: 'Query text is required.' });
        }

        const cases = loadBenchmarkCases();
        const matchedCase = body.presetId
          ? cases.find((c) => c.id === body.presetId) || null
          : null;

        const result = await runVerificationPipeline({
          query: String(body.query),
          evidence: Array.isArray(body.evidence) ? body.evidence : [],
          strategyId: body.strategyId || 'auto',
          mode: body.mode === 'live' ? 'live' : 'local',
          benchmarkCase: matchedCase,
          customCandidateResponse: body.customCandidateResponse || '',
          llmConfig: body.llmConfig || null
        });

        return sendJson(res, 200, result);
      }

      if (req.method === 'GET' && pathname === '/api/benchmark') {
        const report = await runFullBenchmark();
        return sendJson(res, 200, report);
      }

      // Serve static files from /public
      const safeRelPath = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
      const fullPath = join(PUBLIC_DIR, safeRelPath);
      if (!fullPath.startsWith(PUBLIC_DIR) || !existsSync(fullPath)) {
        return sendJson(res, 404, { error: 'Not found' });
      }

      const ext = extname(fullPath);
      const mime = MIME_TYPES[ext] || 'application/octet-stream';
      const content = readFileSync(fullPath);
      res.writeHead(200, {
        'Content-Type': mime,
        'Content-Length': content.length
      });
      res.end(content);
    } catch (err) {
      return sendJson(res, 500, { error: err.message || 'Internal server error' });
    }
  });
}

const isMainModule =
  process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];

if (isMainModule) {
  const PORT = Number(process.env.PORT || 3050);
  const server = createAppServer();
  server.listen(PORT, () => {
    console.log(`Hallucination-Aware Prompt Workbench running at http://localhost:${PORT}`);
  });
}

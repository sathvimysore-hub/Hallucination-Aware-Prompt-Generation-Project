const state = {
  presets: [],
  strategies: [],
  mode: 'local',
  currentEvidence: [],
  activePresetId: null
};

const els = {
  modeLocalBtn: document.getElementById('modeLocalBtn'),
  modeLiveBtn: document.getElementById('modeLiveBtn'),
  liveConfigBar: document.getElementById('liveConfigBar'),
  llmProvider: document.getElementById('llmProvider'),
  llmModel: document.getElementById('llmModel'),
  llmApiKey: document.getElementById('llmApiKey'),
  presetSelect: document.getElementById('presetSelect'),
  presetExpected: document.getElementById('presetExpected'),
  queryInput: document.getElementById('queryInput'),
  evidenceCount: document.getElementById('evidenceCount'),
  evidenceList: document.getElementById('evidenceList'),
  addEvidenceBtn: document.getElementById('addEvidenceBtn'),
  strategySelect: document.getElementById('strategySelect'),
  customDraftInput: document.getElementById('customDraftInput'),
  runPipelineBtn: document.getElementById('runPipelineBtn'),
  runBenchmarkBtn: document.getElementById('runBenchmarkBtn'),
  mRiskScore: document.getElementById('mRiskScore'),
  mRiskLevel: document.getElementById('mRiskLevel'),
  mBaseFaith: document.getElementById('mBaseFaith'),
  mBaseHalluc: document.getElementById('mBaseHalluc'),
  mAwareFaith: document.getElementById('mAwareFaith'),
  mAwareHalluc: document.getElementById('mAwareHalluc'),
  mReduction: document.getElementById('mReduction'),
  mStrategyUsed: document.getElementById('mStrategyUsed'),
  baseStatusBadge: document.getElementById('baseStatusBadge'),
  awareStatusBadge: document.getElementById('awareStatusBadge'),
  baseResponseText: document.getElementById('baseResponseText'),
  awareResponseText: document.getElementById('awareResponseText'),
  revisionBanner: document.getElementById('revisionBanner'),
  baseClaimsList: document.getElementById('baseClaimsList'),
  awareClaimsList: document.getElementById('awareClaimsList'),
  baselinePromptBox: document.getElementById('baselinePromptBox'),
  awarePromptBox: document.getElementById('awarePromptBox'),
  awarePromptTitle: document.getElementById('awarePromptTitle'),
  promptMetaTags: document.getElementById('promptMetaTags'),
  revisionPromptCard: document.getElementById('revisionPromptCard'),
  revisionPromptBox: document.getElementById('revisionPromptBox'),
  riskGaugeFill: document.getElementById('riskGaugeFill'),
  riskGaugeText: document.getElementById('riskGaugeText'),
  riskCoverageText: document.getElementById('riskCoverageText'),
  riskSignalsList: document.getElementById('riskSignalsList'),
  benchmarkEmpty: document.getElementById('benchmarkEmpty'),
  benchmarkResultsWrap: document.getElementById('benchmarkResultsWrap'),
  benchmarkSummaryCards: document.getElementById('benchmarkSummaryCards'),
  benchmarkTableBody: document.getElementById('benchmarkTableBody')
};

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function pct(val) {
  return `${Math.round((Number(val) || 0) * 100)}%`;
}

function verdictBadgeClass(verdict) {
  if (verdict === 'SUPPORTED') return 'badge-green';
  if (verdict === 'ABSTAINED') return 'badge-blue';
  if (verdict === 'CONTRADICTED') return 'badge-red';
  return 'badge-amber';
}

function statusBadgeClass(status) {
  if (status === 'VERIFIED') return 'badge-green';
  if (status === 'HALLUCINATION_DETECTED') return 'badge-red';
  return 'badge-amber';
}

function setMode(mode) {
  state.mode = mode;
  els.modeLocalBtn.classList.toggle('active', mode === 'local');
  els.modeLiveBtn.classList.toggle('active', mode === 'live');
  els.liveConfigBar.classList.toggle('hidden', mode !== 'live');
}

function switchTab(tabName) {
  document.querySelectorAll('.tab').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === tabName);
  });
  document.querySelectorAll('.tab-content').forEach((sec) => {
    sec.classList.toggle('active', sec.id === `tab-${tabName}`);
  });
}

function renderEvidenceEditor() {
  els.evidenceCount.textContent = String(state.currentEvidence.length);
  if (state.currentEvidence.length === 0) {
    els.evidenceList.innerHTML = '<p class="hint">No evidence passages added. Zero-evidence queries trigger high hallucination risk.</p>';
    return;
  }

  els.evidenceList.innerHTML = state.currentEvidence
    .map(
      (ev, idx) => `
      <div class="evidence-item" data-idx="${idx}">
        <div class="evidence-item-head">
          <span class="ev-id-tag">${escapeHtml(ev.id)}</span>
          <input type="text" class="ev-source-input" value="${escapeHtml(ev.source || '')}" placeholder="Source label" />
          <button type="button" class="btn-danger-xs ev-remove-btn">Remove</button>
        </div>
        <textarea rows="3" class="ev-text-input" placeholder="Evidence passage text...">${escapeHtml(ev.text || '')}</textarea>
      </div>`
    )
    .join('');

  els.evidenceList.querySelectorAll('.evidence-item').forEach((node) => {
    const idx = Number(node.dataset.idx);
    node.querySelector('.ev-source-input').addEventListener('input', (e) => {
      state.currentEvidence[idx].source = e.target.value;
    });
    node.querySelector('.ev-text-input').addEventListener('input', (e) => {
      state.currentEvidence[idx].text = e.target.value;
    });
    node.querySelector('.ev-remove-btn').addEventListener('click', () => {
      state.currentEvidence.splice(idx, 1);
      // Re-index IDs cleanly E1, E2...
      state.currentEvidence.forEach((item, i) => {
        item.id = `E${i + 1}`;
      });
      renderEvidenceEditor();
    });
  });
}

function loadPreset(presetId) {
  if (presetId === '__custom__') {
    state.activePresetId = null;
    els.presetExpected.textContent = 'Custom mode: enter any query and evidence passages.';
    return;
  }
  const found = state.presets.find((p) => p.id === presetId);
  if (!found) return;
  state.activePresetId = found.id;
  els.queryInput.value = found.query;
  els.presetExpected.textContent = `Category: ${found.category} — Expected: ${found.expectedBehavior}`;
  state.currentEvidence = found.evidence.map((e) => ({ ...e }));
  els.customDraftInput.value = '';
  renderEvidenceEditor();
}

function renderClaims(container, claims) {
  if (!claims || claims.length === 0) {
    container.innerHTML = '<p class="hint">No atomic claims detected in response.</p>';
    return;
  }
  container.innerHTML = claims
    .map(
      (c) => `
      <div class="claim-item ${escapeHtml(c.verdict)}">
        <div class="claim-top">
          <span><strong>Claim #${c.index}</strong> ${c.matchedEvidenceId ? `&middot; Best match: <code>${escapeHtml(c.matchedEvidenceId)}</code>` : ''}</span>
          <span class="badge ${verdictBadgeClass(c.verdict)}">${escapeHtml(c.verdict)}</span>
        </div>
        <p class="claim-text">${escapeHtml(c.claim)}</p>
        <p class="claim-reason">${escapeHtml(c.reason)}</p>
      </div>`
    )
    .join('');
}

function renderPipelineResult(data) {
  const { riskProfile, prompts, baseline, aware, comparison } = data;

  // Summary cards
  els.mRiskScore.textContent = `${riskProfile.riskScore}/100`;
  els.mRiskLevel.textContent = `Level: ${riskProfile.riskLevel}`;
  els.mBaseFaith.textContent = pct(baseline.verification.metrics.faithfulnessScore);
  els.mBaseHalluc.textContent = `Hallucination: ${pct(baseline.verification.metrics.hallucinationRate)}`;
  els.mAwareFaith.textContent = pct(aware.finalVerification.metrics.faithfulnessScore);
  els.mAwareHalluc.textContent = `Hallucination: ${pct(aware.finalVerification.metrics.hallucinationRate)}`;
  const dropSign = comparison.hallucinationReduction >= 0 ? '-' : '+';
  els.mReduction.textContent = `${dropSign}${pct(Math.abs(comparison.hallucinationReduction))}`;
  els.mStrategyUsed.textContent = `Strategy: ${prompts.aware.strategyId}`;

  // Audit Tab
  els.baseStatusBadge.textContent = baseline.verification.overallStatus;
  els.baseStatusBadge.className = `badge ${statusBadgeClass(baseline.verification.overallStatus)}`;
  els.baseResponseText.textContent = baseline.response;
  renderClaims(els.baseClaimsList, baseline.verification.claims);

  els.awareStatusBadge.textContent = aware.finalVerification.overallStatus;
  els.awareStatusBadge.className = `badge ${statusBadgeClass(aware.finalVerification.overallStatus)}`;
  els.awareResponseText.textContent = aware.finalResponse;

  if (aware.revisionTriggered) {
    els.revisionBanner.classList.remove('hidden');
    els.revisionBanner.textContent =
      `Self-Correction Loop Activated: Initial draft had ${aware.initialVerification.metrics.contradictedCount} contradicted and ${aware.initialVerification.metrics.unverifiedCount} unverified claim(s), which were automatically revised and re-verified.`;
  } else {
    els.revisionBanner.classList.add('hidden');
  }
  renderClaims(els.awareClaimsList, aware.finalVerification.claims);

  // Prompts Tab
  els.baselinePromptBox.textContent = prompts.baseline.fullText;
  els.awarePromptTitle.textContent = `Hallucination-Aware Prompt (${prompts.aware.strategyName})`;
  els.awarePromptBox.textContent = prompts.aware.fullText;
  els.promptMetaTags.innerHTML = `
    <span class="pill pill-muted">Strategy: ${escapeHtml(prompts.aware.strategyId)}</span>
    <span class="pill pill-muted">Est. Tokens: ~${prompts.aware.estimatedTokens}</span>
    <span class="pill pill-muted">Constraints: ${prompts.aware.constraintCount}</span>
  `;

  if (aware.revisionTriggered && aware.revisionPrompt) {
    els.revisionPromptCard.classList.remove('hidden');
    els.revisionPromptBox.textContent = `[SYSTEM]\n${aware.revisionPrompt.systemPrompt}\n\n[USER]\n${aware.revisionPrompt.userPrompt}`;
  } else {
    els.revisionPromptCard.classList.add('hidden');
  }

  // Risk Profiler Tab
  els.riskGaugeFill.style.width = `${riskProfile.riskScore}%`;
  els.riskGaugeText.textContent = `${riskProfile.riskScore} / 100 (${riskProfile.riskLevel})`;
  els.riskCoverageText.textContent = `Query-to-Evidence Lexical Coverage: ${pct(riskProfile.evidenceCoverage)} · Recommended Strategy: ${riskProfile.recommendedStrategy}`;

  if (riskProfile.signals.length === 0) {
    els.riskSignalsList.innerHTML = '<p class="hint">No elevated risk signals detected.</p>';
  } else {
    els.riskSignalsList.innerHTML = riskProfile.signals
      .map(
        (s) => `
        <div class="signal-item">
          <div class="signal-head">
            <span>${escapeHtml(s.label)}</span>
            <span class="badge badge-amber">+${s.weight} risk</span>
          </div>
          <p class="claim-reason">${escapeHtml(s.detail)}</p>
        </div>`
      )
      .join('');
  }
}

async function runPipeline() {
  els.runPipelineBtn.disabled = true;
  els.runPipelineBtn.textContent = 'Running Verification Pipeline...';
  try {
    const payload = {
      query: els.queryInput.value,
      evidence: state.currentEvidence,
      strategyId: els.strategySelect.value,
      mode: state.mode,
      presetId: state.activePresetId,
      customCandidateResponse: els.customDraftInput.value,
      llmConfig:
        state.mode === 'live'
          ? {
              provider: els.llmProvider.value,
              model: els.llmModel.value.trim(),
              apiKey: els.llmApiKey.value.trim()
            }
          : null
    };

    const res = await fetch('/api/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Pipeline execution failed');
    renderPipelineResult(data);
  } catch (err) {
    alert(err.message);
  } finally {
    els.runPipelineBtn.disabled = false;
    els.runPipelineBtn.textContent = 'Compile Prompt & Verify Evidence';
  }
}

async function runFullBenchmark() {
  els.runBenchmarkBtn.disabled = true;
  els.runBenchmarkBtn.textContent = 'Evaluating 30 Cases...';
  try {
    const res = await fetch('/api/benchmark');
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Benchmark failed');

    const { summary, results } = data;
    els.benchmarkEmpty.classList.add('hidden');
    els.benchmarkResultsWrap.classList.remove('hidden');

    els.benchmarkSummaryCards.innerHTML = `
      <div class="metric-card">
        <span class="metric-label">Avg Baseline Faithfulness</span>
        <strong class="metric-value">${pct(summary.baselineAvgFaithfulness)}</strong>
        <span class="metric-sub">Hallucination Rate: ${pct(summary.baselineAvgHallucinationRate)}</span>
      </div>
      <div class="metric-card highlight">
        <span class="metric-label">Avg Verified Faithfulness</span>
        <strong class="metric-value">${pct(summary.awareAvgFaithfulness)}</strong>
        <span class="metric-sub">Hallucination Rate: ${pct(summary.awareAvgHallucinationRate)}</span>
      </div>
      <div class="metric-card">
        <span class="metric-label">Citation Precision</span>
        <strong class="metric-value">${pct(summary.awareAvgCitationPrecision)}</strong>
        <span class="metric-sub">vs Baseline ${pct(summary.baselineAvgCitationPrecision)} (${summary.totalCases} cases)</span>
      </div>
    `;

    els.benchmarkTableBody.innerHTML = results
      .map(
        (r) => `
        <tr data-case-id="${escapeHtml(r.id)}">
          <td><code>${escapeHtml(r.id)}</code></td>
          <td>${escapeHtml(r.category)}</td>
          <td>${escapeHtml(r.title)}</td>
          <td>${r.riskScore} (${escapeHtml(r.riskLevel)})</td>
          <td><code>${escapeHtml(r.strategyUsed)}</code></td>
          <td>${pct(r.baselineMetrics.faithfulnessScore)}</td>
          <td><strong>${pct(r.awareMetrics.faithfulnessScore)}</strong></td>
          <td><span class="badge badge-green">-${pct(r.hallucinationReduction)}</span></td>
        </tr>`
      )
      .join('');

    els.benchmarkTableBody.querySelectorAll('tr').forEach((row) => {
      row.addEventListener('click', () => {
        const cid = row.dataset.caseId;
        els.presetSelect.value = cid;
        loadPreset(cid);
        switchTab('audit');
        runPipeline();
      });
    });

    switchTab('benchmark');
  } catch (err) {
    alert(err.message);
  } finally {
    els.runBenchmarkBtn.disabled = false;
    els.runBenchmarkBtn.textContent = 'Run 30-Case Benchmark';
  }
}

async function init() {
  els.modeLocalBtn.addEventListener('click', () => setMode('local'));
  els.modeLiveBtn.addEventListener('click', () => setMode('live'));
  els.llmProvider.addEventListener('change', () => {
    els.llmModel.value =
      els.llmProvider.value === 'openai' ? 'gpt-4o-mini' : 'gemini-2.5-flash';
  });

  document.querySelectorAll('.tab').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  document.querySelectorAll('.copy-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const target = document.getElementById(btn.dataset.target);
      if (target) {
        await navigator.clipboard.writeText(target.textContent);
        const orig = btn.textContent;
        btn.textContent = 'Copied!';
        setTimeout(() => {
          btn.textContent = orig;
        }, 1200);
      }
    });
  });

  els.addEvidenceBtn.addEventListener('click', () => {
    state.currentEvidence.push({
      id: `E${state.currentEvidence.length + 1}`,
      source: 'Custom Evidence',
      text: ''
    });
    renderEvidenceEditor();
  });

  els.presetSelect.addEventListener('change', (e) => {
    loadPreset(e.target.value);
    if (e.target.value !== '__custom__') {
      runPipeline();
    }
  });

  els.runPipelineBtn.addEventListener('click', runPipeline);
  els.runBenchmarkBtn.addEventListener('click', runFullBenchmark);

  const res = await fetch('/api/presets');
  const data = await res.json();
  state.presets = data.cases || [];
  state.strategies = data.strategies || [];

  els.presetSelect.innerHTML = [
    ...state.presets.map(
      (p) => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.id)}: ${escapeHtml(p.title)} (${escapeHtml(p.category)})</option>`
    ),
    '<option value="__custom__">Custom Query &amp; Evidence</option>'
  ].join('');

  state.strategies.forEach((s) => {
    const opt = document.createElement('option');
    opt.value = s.id;
    opt.textContent = s.name;
    els.strategySelect.appendChild(opt);
  });

  if (state.presets.length > 0) {
    loadPreset(state.presets[0].id);
    await runPipeline();
  }
}

init();

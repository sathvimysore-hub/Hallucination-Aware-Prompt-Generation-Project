# Hallucination-Aware Prompt Generation Using Evidence-Based Verification

A complete prompt engineering workbench and evaluation framework that mitigates LLM hallucinations by profiling query risk, compiling evidence-grounded prompts (CoT citations, Chain-of-Verification, Abstention-First, and Premise Guard), auditing responses at the atomic claim level, and running an automated self-correction revision loop.

## Architecture

1. **Query Intent & Hallucination Risk Profiler** (`src/riskProfiler.js`)
   - Scores queries (`0–100`) across 6 epistemic risk signals: zero/thin evidence coverage, unverified temporal anchors, false presupposition traps, numerical/metric precision risk, multi-entity conflation, and compound questions.
   - Automatically selects the optimal prompt engineering strategy.
2. **Adaptive Prompt Compiler** (`src/promptCompiler.js`, `prompts/templates.json`)
   - Compiles both a **Baseline Naive Prompt** and a **Hallucination-Aware Prompt** with `[E#]` ground-truth citations and `[INSUFFICIENT_EVIDENCE]` abstention rules.
3. **Atomic Claim Evidence Verifier** (`src/evidenceVerifier.js`, `src/nlp.js`)
   - Decomposes responses into atomic claims and verifies each against `[E#]` evidence passages via lexical entailment, number/attribute binding checks, negation polarity checks, and citation validity auditing.
   - Classifies every claim as `SUPPORTED`, `ABSTAINED`, `CONTRADICTED`, or `UNVERIFIED`.
4. **Self-Correction Revision Loop** (`src/revisionLoop.js`)
   - Automatically constructs a targeted verification feedback prompt when hallucinations are detected, revises the draft, and re-verifies.
5. **Interactive Workbench & Benchmark Suite** (`src/server.js`, `public/`, `scripts/run-benchmark.js`)
   - Works **100% offline** in Local Verifier mode and optionally supports **Live LLM API** mode (Google Gemini or OpenAI-compatible endpoints).

## Quick Start

```powershell
- [data/benchmark.json](data/benchmark.json) & [scripts/run-benchmark.js](scripts/run-benchmark.js): 30 curated test cases across normal, difficult, and out-of-scope scenarios.

## Quick Start

```powershell
# Run automated test suite
npm test

# Run 30-case hallucination benchmark CLI
npm run benchmark

# Start the interactive Web Workbench (http://localhost:3050)
npm start
```

# Agent Context Replay

[![Tests](https://github.com/AurexloveU/agent-context-replay/actions/workflows/test.yml/badge.svg)](https://github.com/AurexloveU/agent-context-replay/actions/workflows/test.yml)

Replay the same agent context under two token budgets and locate the passages that survive each one. In the included worker-restart example, a 21-token reduction removes the queue watermark and clips a recovery procedure. The lease rule still fits in full.

给同一组输入换两套预算，检查每条原文在最终上下文里还剩多少，以及在哪个段落能找到。整个示例只在本地分词和比对。

## Reproduce the example

Requires Node.js 22 or newer.

~~~sh
git clone https://github.com/AurexloveU/agent-context-replay.git
cd agent-context-replay
npm ci --ignore-scripts
npm run demo
npm test
~~~

~~~text
baseline: 85/138 input tokens
compact: 64/66 input tokens
lease-owner: full -> full
restart-duplicate: full -> full
recovery-notes: full -> partial
queue-watermark: full -> missing
~~~

Each fraction is the measured size of the assembled text divided by the available input budget. The demo contains four literal-text probes. Its recovery probe retains six of eight sampled substrings in the compact policy.

## Try another policy

Edit the `policies` object in [the example fixture](examples/checkpoint.json). Each policy sets a window, an output reserve and a ceiling for each named section. The assembler takes sections in source order. Inside a section, higher-priority records get first choice of space. The selected records return to source order when rendered.

Items can keep their head, tail, both edges, or require a whole-item fit. The assembler measures headers, separators and trim markers together with the retained text using `o200k_base`. Every accepted cut satisfies both ceilings. The search operates on Unicode code points and can leave spare capacity. Model-specific chat envelopes and tool definitions need a separate allowance. [Tokenizer implementation](https://github.com/niieani/gpt-tokenizer)

~~~sh
node cli.mjs examples/checkpoint.json baseline compact --json
node cli.mjs examples/checkpoint.json baseline compact --check
~~~

The first command emits each item decision, token count, probe location and change. The second exits with status 1 if a probe loses evidence, 0 if the comparison passes, or 2 for an invalid invocation or fixture. The included compact policy deliberately produces a regression.

## Reading the evidence

| Status | What the matcher found |
| --- | --- |
| `full` | The whole probe occurs in a single retained fragment after NFC and whitespace normalization. |
| `partial` | At least one sampled substring occurs in a retained fragment. The report includes the hit count. |
| `missing` | All tested substrings are absent from the searchable fragments. |
| `unscored` | The normalized probe contains fewer than four code points. |

The matcher samples up to eight distinct, evenly spaced 12-code-point substrings. A short probe contributes a single substring. It checks headers as well as item bodies and keeps the two sides of a clipped item separate. Shared wording can produce a partial hit. A paraphrase can lose every sampled substring. Inspect the recorded location when interpreting either result.

`assemble(sections, policy)` returns the rendered text for callers that need it. `compare(fixture, before, after)` returns a diagnostic report containing user-supplied IDs, counts and locations. Both are exported from [the library entry point](src/replay.mjs).

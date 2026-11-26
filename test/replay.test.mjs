import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { assemble, compare, countTokens, replay } from "../src/replay.mjs";

const fixture = JSON.parse(readFileSync(new URL("../examples/checkpoint.json", import.meta.url)));
const policy = (window, limits, reserve = 0) => ({ window, reserve, limits });

test("measures both section and packet ceilings on the final joined strings", () => {
  const sections = ["a", "b"].map((id) => ({
    id, header: id + "\n\nheader", items: [{ id: "item", trim: "edges", text: "窗🧭 é log and retry. ".repeat(10) }],
  }));
  for (let budget = 0; budget < 52; budget++) {
    const result = assemble(sections, policy(budget + 7, { a: 18, b: 29 }, 7));
    assert.equal(result.tokens, countTokens(result.text));
    assert.ok(result.tokens <= budget);
    assert.ok(result.sections.every((row) => row.tokens <= row.limit));
    assert.ok(result.text.isWellFormed());
  }
});

test("higher priority wins space while output stays in source order", () => {
  const items = [
    { id: "first", text: "alpha", priority: 1 },
    { id: "long", text: "This item is intentionally far too long to fit.".repeat(8) },
    { id: "last", text: "omega", priority: 7 },
  ];
  const expected = "alpha\n\nomega";
  const { text, sections } = assemble([{ id: "s", items }], policy(countTokens(expected), { s: 80 }));
  assert.equal(text, expected);
  assert.deepEqual(sections[0].items.map((i) => i.status), ["full", "omitted", "full"]);
});

test("empty sections, literal special-token strings and all three clip directions", () => {
  assert.equal(assemble([{ id: "s", header: "Unused", items: [] }], policy(8, { s: 8 })).text, "");
  const text = "first <|endoftext|> " + "simple words in the center ".repeat(10) + "last";
  assert.ok(countTokens(text) > 10);
  for (const trim of ["head", "tail", "edges"]) {
    const out = assemble([{ id: "s", items: [{ id: "i", text, trim }] }], policy(18, { s: 18 }));
    assert.equal(out.sections[0].items[0].status, "shortened");
    assert.equal(out.text.startsWith("first"), trim !== "tail");
    assert.equal(out.text.endsWith("last"), trim !== "head");
    assert.ok(out.tokens <= 18);
  }
});

test("checks full matches across entries before settling for lexical overlap", () => {
  const sentence = "A sequence number travels with every checkpoint.";
  const f = {
    sections: [{ id: "s", header: "Release\n\nnotes", items: [
      { id: "a", text: "A sequence number might be missing." },
      { id: "b", text: sentence },
    ] }],
    probes: [{ id: "p", text: sentence }, { id: "h", text: "Release   notes" }, { id: "tiny", text: "ok" }],
    policies: { p: policy(100, { s: 100 }) },
  };
  const [match, header, tiny] = replay(f, "p").probes;
  assert.equal(match.status, "full");
  assert.deepEqual(match.location, { section: "s", item: "b" });
  assert.deepEqual(header.location, { section: "s", item: null });
  assert.equal(tiny.status, "unscored");
});

test("a probe cannot acquire a match across entry boundaries", () => {
  const f = {
    sections: [{ id: "s", items: [{ id: "a", text: "alpha" }, { id: "b", text: "beta" }] }],
    probes: [{ id: "seam", text: "alpha beta" }], policies: { p: policy(20, { s: 20 }) },
  };
  assert.equal(replay(f, "p").probes[0].status, "missing");
});

test("separates a partial match from a loss and returns text-free reports", () => {
  const out = compare(fixture, "baseline", "compact");
  assert.deepEqual(out.changes.map((c) => [c.id, c.to, c.regression, c.moved]), [
    ["recovery-notes", "partial", true, false], ["queue-watermark", "missing", true, false],
  ]);
  assert.ok(out.after.tokens < out.before.tokens);
  assert.ok(!JSON.stringify(out).includes(fixture.sections[0].items[0].text));
  assert.deepEqual(compare(fixture, "baseline", "baseline").changes, []);
});

test("rejects missing or unknown limits, duplicate IDs and invalid reserves", () => {
  const s = [{ id: "s", items: [] }];
  assert.throws(() => assemble(s, policy(10, {})), /limit/);
  assert.throws(() => assemble(s, policy(10, { s: 5, typo: 4 })), /unknown section/);
  assert.throws(() => assemble([...s, ...s], policy(10, { s: 5 })), /unique/);
  assert.throws(() => assemble(s, policy(10, { s: 5 }, 11)), /reserve/);
});

test("the command-line regression gate distinguishes loss, success and bad input", () => {
  const cwd = fileURLToPath(new URL("..", import.meta.url));
  const run = (candidate) => spawnSync(process.execPath, ["cli.mjs", "examples/checkpoint.json", "baseline", candidate, "--json", "--check"], { cwd, encoding: "utf8" });
  const lost = run("compact");
  assert.equal(lost.status, 1);
  assert.equal(JSON.parse(lost.stdout).after.policy, "compact");
  assert.equal(run("baseline").status, 0);
  assert.equal(run("unknown").status, 2);
});

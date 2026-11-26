import { assemble, checkIds } from "./assemble.mjs";

export { assemble, countTokens } from "./assemble.mjs";

function normalize(text) {
  return text.normalize("NFC").replace(/\s+/gu, " ").trim();
}

// Sample at most eight distinct twelve-code-point substrings, including both
// endpoints. This reports literal evidence and does not infer paraphrases.
function shingles(characters) {
  const width = 12;
  if (characters.length <= width) return [characters.join("")];
  const last = characters.length - width;
  const count = Math.min(8, last + 1);
  const result = new Set();
  for (let i = 0; i < count; i++) {
    const start = Math.round(i * last / (count - 1));
    result.add(characters.slice(start, start + width).join(""));
  }
  return [...result];
}

function trace(probe, entries) {
  if (typeof probe.text !== "string") throw new TypeError("probe text must be a string");
  const query = normalize(probe.text);
  const characters = Array.from(query);
  const outcome = { id: probe.id, status: "missing", location: null, hits: 0, samples: 0 };
  if (characters.length < 4) return { ...outcome, status: "unscored" };
  const samples = shingles(characters);
  outcome.samples = samples.length;
  for (const entry of entries) {
    const location = { section: entry.section, item: entry.item };
    if (entry.fragments.some((fragment) => fragment.includes(query))) {
      return { ...outcome, status: "full", location, hits: samples.length };
    }
    const hits = samples.filter((sample) => entry.fragments.some((fragment) => fragment.includes(sample))).length;
    if (hits > outcome.hits) Object.assign(outcome, { status: "partial", location, hits });
  }
  return outcome;
}

export function replay(fixture, policyName) {
  if (!Object.hasOwn(fixture.policies ?? {}, policyName)) throw new Error("unknown policy: " + policyName);
  checkIds(fixture.probes, "probes");
  const packet = assemble(fixture.sections, fixture.policies[policyName]);
  const index = packet.entries.map((entry) => ({ ...entry, fragments: entry.fragments.map(normalize) }));
  return {
    policy: policyName, tokenizer: "o200k_base", tokens: packet.tokens, budget: packet.budget,
    reserve: packet.reserve, sections: packet.sections, probes: fixture.probes.map((probe) => trace(probe, index)),
  };
}

const strength = { missing: 0, partial: 1, full: 2, unscored: 0 };

export function compare(fixture, beforePolicy, afterPolicy) {
  const before = replay(fixture, beforePolicy);
  const after = replay(fixture, afterPolicy);
  const changes = [];
  for (let i = 0; i < before.probes.length; i++) {
    const first = before.probes[i];
    const next = after.probes[i];
    const moved = Boolean(first.location && next.location &&
      (first.location.section !== next.location.section || first.location.item !== next.location.item));
    if (first.status !== next.status || moved || first.hits !== next.hits) {
      changes.push({
        id: first.id, from: first.status, to: next.status, moved, beforeHits: first.hits, afterHits: next.hits,
        regression: strength[next.status] < strength[first.status] ||
          (next.status === "partial" && first.status === "partial" && next.hits < first.hits),
      });
    }
  }
  return { before, after, tokenDelta: after.tokens - before.tokens, changes };
}

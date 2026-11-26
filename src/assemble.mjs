import { encode } from "gpt-tokenizer/encoding/o200k_base";

const literalText = { disallowedSpecial: new Set() };
const trimModes = new Set(["none", "head", "tail", "edges"]);
const separator = "\n\n";

export function countTokens(text) {
  return encode(text, literalText).length;
}

function nonnegativeInteger(value, name) {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new TypeError(name + " must be a nonnegative safe integer");
  }
  return value;
}

export function checkIds(rows, name) {
  if (!Array.isArray(rows)) throw new TypeError(name + " must be an array");
  const seen = new Set();
  for (const row of rows) {
    if (typeof row?.id !== "string" || !row.id.trim() || seen.has(row.id)) {
      throw new Error(name + " requires nonempty, unique string IDs");
    }
    seen.add(row.id);
  }
}

function clippedText(characters, keep, mode) {
  const left = mode === "tail" ? 0 : mode === "head" ? keep : Math.ceil(keep / 2);
  const right = keep - left;
  const prefix = characters.slice(0, left).join("");
  const suffix = right ? characters.slice(-right).join("") : "";
  return {
    text: [prefix, "[…]", suffix].filter(Boolean).join(" "),
    fragments: [prefix, suffix].filter(Boolean),
  };
}

// Search by Unicode code point so a cut cannot split a surrogate pair.
// BPE length is not monotonic in a prefix length. Every accepted cut is
// measured against the actual rendered packet, even if a longer one might fit.
function fitItem(text, mode, fits) {
  if (fits(text)) return { text, fragments: [text] };
  if (mode === "none") return null;
  const characters = Array.from(text);
  let low = 1;
  let high = characters.length - 1;
  let best = null;
  while (low <= high) {
    const middle = Math.floor((low + high) / 2);
    const candidate = clippedText(characters, middle, mode);
    if (fits(candidate.text)) {
      best = candidate;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  return best;
}

function renderSection(header, selected) {
  return [header, ...selected.map((item) => item.text)].filter(Boolean).join(separator);
}

export function assemble(sections, policy) {
  checkIds(sections, "sections");
  const window = nonnegativeInteger(policy?.window, "window");
  const reserve = nonnegativeInteger(policy.reserve, "reserve");
  if (reserve > window) throw new RangeError("reserve exceeds window");
  const budget = window - reserve;
  const limits = policy.limits;
  if (!limits || typeof limits !== "object" || Array.isArray(limits)) {
    throw new TypeError("limits must be an object keyed by section ID");
  }
  const ids = new Set(sections.map((section) => section.id));
  for (const id of Object.keys(limits)) {
    if (!ids.has(id)) throw new Error("unknown section in limits: " + id);
  }

  const blocks = [];
  const entries = [];
  const reports = [];
  for (const section of sections) {
    const limit = nonnegativeInteger(Object.hasOwn(limits, section.id) ? limits[section.id] : undefined, "limit for " + section.id);
    const header = section.header ?? "";
    if (typeof header !== "string") throw new TypeError("header must be a string");
    checkIds(section.items, section.id + ".items");
    const ranked = section.items.map((item, index) => {
      const trim = item.trim ?? "none";
      const priority = item.priority ?? 0;
      if (typeof item.text !== "string" || !trimModes.has(trim) || !Number.isFinite(priority)) {
        throw new TypeError("invalid text, trim mode or priority for item " + item.id);
      }
      return { id: item.id, text: item.text, index, trim, priority };
    }).sort((a, b) => b.priority - a.priority || a.index - b.index);

    const selected = [];
    const decisions = [];
    for (const item of ranked) {
      // Keep selection order independent of the order in the final prompt.
      const at = selected.findIndex((other) => other.index > item.index);
      const index = at === -1 ? selected.length : at;
      const fits = (text) => {
        const trial = selected.slice();
        trial.splice(index, 0, { text });
        const block = renderSection(header, trial);
        return countTokens(block) <= limit && countTokens([...blocks, block].join(separator)) <= budget;
      };
      const kept = item.text.trim() ? fitItem(item.text, item.trim, fits) : null;
      if (kept) selected.splice(index, 0, { ...kept, id: item.id, index: item.index });
      decisions[item.index] = {
        id: item.id,
        status: !kept ? "omitted" : kept.text === item.text ? "full" : "shortened",
        sourceTokens: countTokens(item.text),
        renderedTokens: kept ? countTokens(kept.text) : 0,
      };
    }
    const block = selected.length ? renderSection(header, selected) : "";
    if (selected.length) {
      blocks.push(block);
      if (header) entries.push({ section: section.id, item: null, fragments: [header] });
      for (const item of selected) {
        entries.push({ section: section.id, item: item.id, fragments: item.fragments });
      }
    }
    reports.push({ id: section.id, tokens: countTokens(block), limit, items: decisions });
  }
  const text = blocks.join(separator);
  return { text, entries, tokens: countTokens(text), budget, reserve, sections: reports };
}

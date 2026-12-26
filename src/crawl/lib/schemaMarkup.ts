/**
 * Structured-data parsing. The crawler stores the *contents* of every `<script type="application/ld+json">` tag
 * verbatim, in a column named `schemaTypes`. Renaming the column would be a migration over stored data that is
 * still useful, and the raw text is worth keeping — it is the only way to show someone what is actually on their
 * page. So the raw stays, and everything that wants meaning comes through here. Deliberately forgiving. Real pages
 * ship duplicated blocks, `@graph` wrappers, arrays at the root, `@type` as an array, and blocks that simply do
 * not parse. A block that fails is counted, not dropped: markup a browser cannot read is a finding, and silently
 * showing "no structured data" for it would hide the problem that matters most.
 */

/** Caps. A page with more entities than this has other problems. */
const MAX_ENTITIES = 40;
const MAX_FIELDS_PER_ENTITY = 8;
const MAX_VALUE_CHARS = 160;
const MAX_DEPTH = 6;

export interface SchemaField {
  key: string;
  value: string;
}

export interface SchemaEntity {
  /** Bare type name: "Product", never "https://schema.org/Product". */
  type: string;
  /** `name` or `headline`, when the entity carries one. */
  name: string | null;
  /** Scalar properties, truncated. Nested typed objects become their own entity. */
  fields: SchemaField[];
  /** Nesting level, so the UI can indent rather than flatten everything. */
  depth: number;
}

export interface ParsedSchema {
  /** Distinct type names, most-nested-first order preserved by appearance. */
  types: string[];
  entities: SchemaEntity[];
  /** Blocks that were present but could not be parsed. */
  invalid: number;
  /** How many `<script>` blocks the page carried. */
  blocks: number;
}

export const EMPTY_SCHEMA: ParsedSchema = { types: [], entities: [], invalid: 0, blocks: 0 };

/** Strip the schema.org prefix and any array wrapper from a `@type`. */
function typeNames(value: unknown): string[] {
  const one = (raw: unknown): string | null => {
    if (typeof raw !== "string") return null;
    const name = raw.trim().replace(/^https?:\/\/schema\.org\//i, "").trim();
    return name || null;
  };
  if (Array.isArray(value)) {
    return value.map(one).filter((name): name is string => !!name);
  }
  const single = one(value);
  return single ? [single] : [];
}

function scalar(value: unknown): string | null {
  if (typeof value === "string") {
    const text = value.trim();
    if (!text) return null;
    return text.length > MAX_VALUE_CHARS ? `${text.slice(0, MAX_VALUE_CHARS - 1)}…` : text;
  }
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (typeof value === "boolean") return value ? "true" : "false";
  return null;
}

/** An object that is only `{ "@id": "…" }` is a reference, not an entity. */
function isReferenceOnly(node: Record<string, unknown>): boolean {
  const keys = Object.keys(node);
  return keys.length > 0 && keys.every((key) => key === "@id");
}

function walk(node: unknown, depth: number, out: SchemaEntity[]): void {
  if (out.length >= MAX_ENTITIES || depth > MAX_DEPTH) return;

  if (Array.isArray(node)) {
    for (const item of node) walk(item, depth, out);
    return;
  }
  if (!node || typeof node !== "object") return;

  const record = node as Record<string, unknown>;

  // `@graph` is a container, not an entity: descend without emitting a level.
  if (record["@graph"]) {
    walk(record["@graph"], depth, out);
  }

  const types = typeNames(record["@type"]);
  if (types.length === 0 || isReferenceOnly(record)) {
    // Untyped wrapper: its typed children still matter.
    for (const [key, value] of Object.entries(record)) {
      if (key.startsWith("@")) continue;
      walk(value, depth, out);
    }
    return;
  }

  const fields: SchemaField[] = [];
  const nested: unknown[] = [];
  for (const [key, value] of Object.entries(record)) {
    if (key.startsWith("@")) continue;
    if (key === "name" || key === "headline") continue;

    const flat = scalar(value);
    if (flat !== null) {
      if (fields.length < MAX_FIELDS_PER_ENTITY) fields.push({ key, value: flat });
      continue;
    }
    if (Array.isArray(value) && value.every((item) => scalar(item) !== null) && value.length > 0) {
      if (fields.length < MAX_FIELDS_PER_ENTITY) {
        fields.push({ key, value: value.map(scalar).join(", ").slice(0, MAX_VALUE_CHARS) });
      }
      continue;
    }
    nested.push(value);
  }

  out.push({
    type: types.join(" · "),
    name: scalar(record.name) ?? scalar(record.headline),
    fields,
    depth,
  });

  for (const value of nested) walk(value, depth + 1, out);
}

/**
 * Parse the raw JSON-LD blocks a crawl stored for one page. Accepts whatever the column holds: an array of raw
 * strings, a single string, or already-parsed objects from an older crawl.
 */
export function parseSchemaMarkup(stored: unknown): ParsedSchema {
  const blocks: unknown[] = Array.isArray(stored) ? stored : stored == null ? [] : [stored];
  if (blocks.length === 0) return EMPTY_SCHEMA;

  const entities: SchemaEntity[] = [];
  let invalid = 0;

  for (const block of blocks) {
    if (block == null) continue;
    let parsed: unknown = block;
    if (typeof block === "string") {
      const text = block.trim();
      if (!text) continue;
      try {
        parsed = JSON.parse(text);
      } catch {
        // Malformed markup is a fact about the page, not a gap in the reader.
        invalid += 1;
        continue;
      }
    }
    walk(parsed, 0, entities);
  }

  const types: string[] = [];
  for (const entity of entities) {
    for (const name of entity.type.split(" · ")) {
      if (name && !types.includes(name)) types.push(name);
    }
  }

  return { types, entities, invalid, blocks: blocks.filter(Boolean).length };
}

/** Distinct type names, lowercased — what a comparison between two pages should actually be over. */
export function schemaTypeSet(stored: unknown): Set<string> {
  return new Set(parseSchemaMarkup(stored).types.map((name) => name.toLowerCase()));
}

// Public slices of the game index.html. FRAG-064 may change title UI markup,
// but these slices must stay byte-for-byte with main.

function collect(html, kind, pattern) {
  const parts = [];
  for (const match of html.matchAll(pattern)) parts.push({ kind, text: match[0] });
  return parts;
}

function collectId(html, id) {
  const pattern = new RegExp(
    `<([a-zA-Z][\\w:-]*)\\b[^>]*\\bid\\s*=\\s*["']${id}["'][^>]*>[\\s\\S]*?<\\/\\1>`,
    "g",
  );
  return collect(html, id, pattern);
}

/** Exact public tags and blocks, in document order within each kind. */
export function extractIndexPublic(html) {
  return [
    ...collect(html, "title", /<title\b[^>]*>[\s\S]*?<\/title>/gi),
    ...collect(html, "meta", /<meta\b[\s\S]*?>/gi),
    ...collect(html, "canonical", /<link\b[^>]*\brel\s*=\s*["']canonical["'][^>]*>/gi),
    ...collect(html, "jsonld", /<script\b[^>]*\btype\s*=\s*["']application\/ld\+json["'][^>]*>[\s\S]*?<\/script>/gi),
    ...collectId(html, "title-warning"),
    ...collectId(html, "title-about"),
    ...collect(html, "touch-warning", /<section\b[^>]*\bid\s*=\s*["']touch-warning["'][^>]*>[\s\S]*?<\/section>/gi),
  ];
}

export function serializeIndexPublic(html) {
  return extractIndexPublic(html)
    .map((part) => `${part.kind}\n${part.text}`)
    .join("\n\n");
}

export function indexPublicDiff(beforeHtml, afterHtml) {
  const before = extractIndexPublic(beforeHtml);
  const after = extractIndexPublic(afterHtml);
  if (before.length !== after.length) {
    return `public part count ${after.length} wanted ${before.length}`;
  }
  for (let i = 0; i < before.length; i += 1) {
    if (before[i].kind !== after[i].kind || before[i].text !== after[i].text) {
      return `${before[i].kind} changed`;
    }
  }
  if (serializeIndexPublic(beforeHtml) !== serializeIndexPublic(afterHtml)) {
    return "public copy changed";
  }
  return null;
}

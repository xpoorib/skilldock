/**
 * Text/binary classification for skill files.
 *
 * Skill references and scripts are text assets the model may read; assets may
 * legitimately be binary (images, fonts). We classify primarily by extension
 * and fall back to a content sniff for unknown extensions so that storage
 * metadata and download behavior stay correct.
 */
const TEXT_EXTENSIONS = new Set([
  "md", "markdown", "txt", "text", "json", "yaml", "yml", "toml", "ini", "cfg", "conf",
  "csv", "tsv", "xml", "svg", "html", "htm", "css", "scss", "sass", "less",
  "js", "mjs", "cjs", "jsx", "ts", "tsx", "py", "pyi", "rb", "go", "rs", "java", "kt",
  "swift", "c", "h", "cpp", "hpp", "cs", "php", "sh", "bash", "zsh", "fish", "ps1",
  "sql", "r", "dart", "vue", "svelte", "astro", "graphql", "proto", "env",
  "gitignore", "editorconfig", "dockerfile", "makefile", "license", "readme",
  "lock", "am", "cmake", "gradle", "properties", "patch", "diff", "log",
]);

const SUFFIXLESS_TEXT_FILES = new Set([
  "license", "readme", "changelog", "notice", "authors", "contributors",
  "dockerfile", "makefile", ".gitignore", ".editorconfig", ".npmignore",
  ".gitattributes", ".dockerignore", ".env.example", ".nvmrc",
]);

export function fileExtension(path: string): string {
  const base = path.split("/").pop() ?? "";
  const idx = base.lastIndexOf(".");
  return idx <= 0 ? "" : base.slice(idx + 1).toLowerCase();
}

function looksBinary(content: Uint8Array): boolean {
  const probe = content.subarray(0, 8 * 1024);
  let suspicious = 0;
  for (const byte of probe) {
    if (byte === 0) return true;
    if (byte < 7 || (byte > 13 && byte < 32 && byte !== 27)) suspicious++;
  }
  return probe.length > 0 && suspicious / probe.length > 0.15;
}

/** Text classification for a file given its path and content. */
export function isTextFile(path: string, content: Uint8Array): boolean {
  const base = (path.split("/").pop() ?? "").toLowerCase();
  if (SUFFIXLESS_TEXT_FILES.has(base)) return true;
  const ext = fileExtension(path);
  if (ext && TEXT_EXTENSIONS.has(ext)) return true;
  if (ext === "") return true; // unknown suffix-less files: sniff content
  return !looksBinary(content);
}

export function isTextFileByPath(path: string): boolean {
  const base = (path.split("/").pop() ?? "").toLowerCase();
  if (SUFFIXLESS_TEXT_FILES.has(base)) return true;
  const ext = fileExtension(path);
  if (ext === "") return true;
  return TEXT_EXTENSIONS.has(ext);
}

// Minimal extension -> MIME map used for serving file downloads.
const MIME_BY_EXTENSION: Record<string, string> = {
  md: "text/markdown", txt: "text/plain", json: "application/json",
  yaml: "text/yaml", yml: "text/yaml", toml: "text/plain", csv: "text/csv",
  html: "text/html", css: "text/css", js: "text/javascript", mjs: "text/javascript",
  ts: "text/plain", py: "text/x-python", sh: "text/x-shellscript",
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif",
  svg: "image/svg+xml", webp: "image/webp", ico: "image/x-icon",
  pdf: "application/pdf", zip: "application/zip", woff: "font/woff",
  woff2: "font/woff2", ttf: "font/ttf",
};

export function guessMimeType(path: string): string {
  return MIME_BY_EXTENSION[fileExtension(path)] ?? "application/octet-stream";
}

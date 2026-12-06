/**
 * Minimal, dependency-free HTML pages for the authorize flow. All
 * user-controlled values are HTML-escaped before interpolation.
 */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export interface AuthorizePageParams {
  clientName: string;
  scopes: string;
  hiddenFields: Array<{ name: string; value: string }>;
  error?: string;
  loggedInAs?: string | null;
}

const PAGE_CSS = `
  :root { color-scheme: light dark; }
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
         display: flex; align-items: center; justify-content: center; min-height: 100vh;
         margin: 0; background: #f6f7f9; color: #1c1e21; }
  .card { background: #fff; border-radius: 12px; box-shadow: 0 4px 24px rgba(0,0,0,.08);
          padding: 32px; width: 360px; max-width: 92vw; }
  h1 { font-size: 20px; margin: 0 0 8px; }
  .brand { color: #6366f1; font-weight: 700; letter-spacing: .5px; font-size: 13px;
           text-transform: uppercase; margin-bottom: 12px; }
  p { font-size: 14px; line-height: 1.5; margin: 8px 0; }
  .scopes { background: #eef2ff; border-radius: 8px; padding: 8px 12px; font-size: 13px; }
  label { display: block; font-size: 13px; margin: 12px 0 4px; font-weight: 600; }
  input[type=email], input[type=password] { width: 100%; box-sizing: border-box; padding: 10px;
           border: 1px solid #d0d5dd; border-radius: 8px; font-size: 14px; }
  button { width: 100%; margin-top: 16px; padding: 12px; border: 0; border-radius: 8px;
           background: #4f46e5; color: #fff; font-size: 15px; font-weight: 600; cursor: pointer; }
  button:hover { background: #4338ca; }
  .error { background: #fef2f2; color: #b91c1c; border-radius: 8px; padding: 8px 12px;
           font-size: 13px; margin-bottom: 8px; }
  .hint { color: #667085; font-size: 12px; margin-top: 12px; }
`;

export function renderAuthorizePage(params: AuthorizePageParams): string {
  const hidden = params.hiddenFields
    .map(
      (field) =>
        `<input type="hidden" name="${escapeHtml(field.name)}" value="${escapeHtml(field.value)}" />`,
    )
    .join("\n      ");
  const errorBlock = params.error
    ? `<div class="error">${escapeHtml(params.error)}</div>`
    : "";
  const loggedInNote = params.loggedInAs
    ? `<p>Signed in as <strong>${escapeHtml(params.loggedInAs)}</strong>.</p>`
    : "";
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Authorize — SkillDock</title>
<style>${PAGE_CSS}</style>
</head>
<body>
  <div class="card">
    <div class="brand">SkillDock</div>
    <h1>Authorize ${escapeHtml(params.clientName)}</h1>
    ${errorBlock}
    ${loggedInNote}
    <p><strong>${escapeHtml(params.clientName)}</strong> wants to connect to your SkillDock account.</p>
    <div class="scopes">Requested access: <strong>${escapeHtml(params.scopes)}</strong></div>
    <form method="post" action="/authorize">
      ${hidden}
      <label for="email">Email</label>
      <input id="email" name="email" type="email" autocomplete="username" required />
      <label for="password">Password</label>
      <input id="password" name="password" type="password" autocomplete="current-password" required />
      <button type="submit">Sign in &amp; authorize</button>
    </form>
    <p class="hint">By authorizing, you allow this client to manage skills on your behalf.
    Revoke access any time by revoking its tokens.</p>
  </div>
</body>
</html>`;
}

export function renderErrorPage(title: string, message: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8" /><title>${escapeHtml(title)} — SkillDock</title><style>${PAGE_CSS}</style></head>
<body><div class="card"><div class="brand">SkillDock</div><h1>${escapeHtml(title)}</h1>
<div class="error">${escapeHtml(message)}</div>
<p class="hint">Go back and try again. If the problem persists, contact the SkillDock operator.</p></div></body></html>`;
}

export function renderLandingPage(params: {
  version: string;
  mcpUrl: string;
  stateless: boolean;
}): string {
  return `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8" /><title>SkillDock MCP Server</title><style>${PAGE_CSS}</style></head>
<body><div class="card">
<div class="brand">SkillDock</div>
<h1>SkillDock MCP server ${escapeHtml(params.version)}</h1>
<p>This is the SkillDock remote MCP endpoint for ChatGPT and other MCP clients.</p>
<p><strong>MCP endpoint:</strong> <code>${escapeHtml(params.mcpUrl)}</code></p>
<p><strong>Transport:</strong> Streamable HTTP${params.stateless ? " (stateless)" : " (stateful sessions)"}</p>
<p><strong>Auth:</strong> OAuth 2.1 with PKCE — discovery at
<code>/.well-known/oauth-protected-resource</code></p>
<p class="hint">See the repository README for connection instructions.</p>
</div></body></html>`;
}

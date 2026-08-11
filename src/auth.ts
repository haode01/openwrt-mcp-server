import { randomUUID, randomBytes } from "crypto";
import type { Request, Response, NextFunction } from "express";

// In-memory stores
const authCodes = new Map<string, { clientId: string; redirectUri: string; expiresAt: number }>();
const accessTokens = new Map<string, { clientId: string; expiresAt: number }>();
const registeredClients = new Map<string, { clientId: string; redirectUris: string[] }>();

function getServerPassword(): string {
  return process.env.MCP_PASSWORD || "openwrt";
}

function getBaseUrl(req: Request): string {
  if (process.env.MCP_BASE_URL) return process.env.MCP_BASE_URL;
  const proto = req.headers["x-forwarded-proto"] || req.protocol || "http";
  const host = req.headers["x-forwarded-host"] || req.headers.host || "localhost:3000";
  return `${proto}://${host}`;
}

function isAuthEnabled(): boolean {
  return !!(process.env.MCP_PASSWORD || process.env.MCP_AUTH_TOKEN);
}

function getStaticToken(): string | undefined {
  return process.env.MCP_AUTH_TOKEN;
}

/**
 * OAuth 2.0 Protected Resource Metadata (RFC 9728)
 */
export function oauthProtectedResource(req: Request, res: Response): void {
  if (!isAuthEnabled()) {
    res.status(404).json({ error: "Auth not configured" });
    return;
  }
  const base = getBaseUrl(req);
  res.json({
    resource: base,
    authorization_servers: [base],
    bearer_methods_supported: ["header"],
  });
}

/**
 * OAuth 2.0 Authorization Server Metadata (RFC 8414)
 */
export function oauthAuthorizationServer(req: Request, res: Response): void {
  if (!isAuthEnabled()) {
    res.status(404).json({ error: "Auth not configured" });
    return;
  }
  const base = getBaseUrl(req);
  res.json({
    issuer: base,
    authorization_endpoint: `${base}/oauth/authorize`,
    token_endpoint: `${base}/oauth/token`,
    registration_endpoint: `${base}/oauth/register`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code"],
    token_endpoint_auth_methods_supported: ["none"],
    code_challenge_methods_supported: ["S256"],
  });
}

/**
 * Dynamic Client Registration (RFC 7591)
 */
export function oauthRegister(req: Request, res: Response): void {
  const { redirect_uris, client_name } = req.body || {};
  const clientId = `client_${randomUUID()}`;

  registeredClients.set(clientId, {
    clientId,
    redirectUris: redirect_uris || [],
  });

  res.status(201).json({
    client_id: clientId,
    client_name: client_name || "MCP Client",
    redirect_uris: redirect_uris || [],
    grant_types: ["authorization_code"],
    response_types: ["code"],
    token_endpoint_auth_method: "none",
  });
}

/**
 * Authorization Endpoint - GET shows login form, POST handles login
 */
export function oauthAuthorize(req: Request, res: Response): void {
  const { client_id, redirect_uri, state, response_type, code_challenge, code_challenge_method } = req.query as Record<string, string>;

  if (req.method === "GET") {
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.send(`<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>OpenWrt MCP Server - 认证</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; background: #0f172a; color: #e2e8f0; display: flex; align-items: center; justify-content: center; min-height: 100vh; }
    .card { background: #1e293b; border-radius: 12px; padding: 2rem; width: 360px; box-shadow: 0 4px 24px rgba(0,0,0,0.3); }
    h1 { font-size: 1.25rem; margin-bottom: 0.5rem; color: #38bdf8; }
    p { font-size: 0.875rem; color: #94a3b8; margin-bottom: 1.5rem; }
    label { display: block; font-size: 0.875rem; margin-bottom: 0.5rem; color: #cbd5e1; }
    input[type="password"] { width: 100%; padding: 0.625rem; border: 1px solid #334155; border-radius: 8px; background: #0f172a; color: #e2e8f0; font-size: 1rem; outline: none; }
    input[type="password"]:focus { border-color: #38bdf8; }
    button { width: 100%; margin-top: 1rem; padding: 0.625rem; border: none; border-radius: 8px; background: #0ea5e9; color: #fff; font-size: 1rem; cursor: pointer; font-weight: 500; }
    button:hover { background: #0284c7; }
    .error { color: #f87171; font-size: 0.8rem; margin-top: 0.5rem; display: none; }
  </style>
</head>
<body>
  <div class="card">
    <h1>🔒 OpenWrt MCP Server</h1>
    <p>请输入服务器密码以授权访问</p>
    <form method="POST" action="/oauth/authorize">
      <input type="hidden" name="client_id" value="${client_id || ""}">
      <input type="hidden" name="redirect_uri" value="${redirect_uri || ""}">
      <input type="hidden" name="state" value="${state || ""}">
      <input type="hidden" name="response_type" value="${response_type || "code"}">
      <input type="hidden" name="code_challenge" value="${code_challenge || ""}">
      <input type="hidden" name="code_challenge_method" value="${code_challenge_method || ""}">
      <label for="password">密码</label>
      <input type="password" id="password" name="password" placeholder="输入密码" autofocus required>
      <button type="submit">授权</button>
    </form>
  </div>
</body>
</html>`);
    return;
  }

  // POST - handle login
  const { password, redirect_uri: postRedirectUri, client_id: postClientId, state: postState, code_challenge: postCodeChallenge, code_challenge_method: postCodeChallengeMethod } = req.body || {};

  const finalRedirectUri = postRedirectUri || redirect_uri;
  const finalState = postState || state;
  const finalClientId = postClientId || client_id;

  if (password !== getServerPassword()) {
    res.status(403).setHeader("Content-Type", "text/html; charset=utf-8");
    res.send(`<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>认证失败</title>
<style>body{font-family:sans-serif;background:#0f172a;color:#f87171;display:flex;align-items:center;justify-content:center;min-height:100vh;}</style>
</head><body><div><h2>❌ 密码错误</h2><p><a href="javascript:history.back()" style="color:#38bdf8">返回重试</a></p></div></body></html>`);
    return;
  }

  const code = randomBytes(32).toString("hex");
  authCodes.set(code, {
    clientId: finalClientId,
    redirectUri: finalRedirectUri,
    expiresAt: Date.now() + 5 * 60 * 1000, // 5 minutes
  });

  const redirectUrl = new URL(finalRedirectUri);
  redirectUrl.searchParams.set("code", code);
  if (finalState) redirectUrl.searchParams.set("state", finalState);

  res.redirect(302, redirectUrl.toString());
}

/**
 * Token Endpoint - exchange auth code for access token
 */
export function oauthToken(req: Request, res: Response): void {
  const { grant_type, code, redirect_uri, client_id } = req.body || {};

  if (grant_type !== "authorization_code") {
    res.status(400).json({ error: "unsupported_grant_type" });
    return;
  }

  const authCode = authCodes.get(code);
  if (!authCode || authCode.expiresAt < Date.now()) {
    authCodes.delete(code);
    res.status(400).json({ error: "invalid_grant", error_description: "Invalid or expired authorization code" });
    return;
  }

  authCodes.delete(code);

  const token = randomBytes(48).toString("hex");
  accessTokens.set(token, {
    clientId: authCode.clientId,
    expiresAt: Date.now() + 24 * 60 * 60 * 1000, // 24 hours
  });

  res.json({
    access_token: token,
    token_type: "Bearer",
    expires_in: 86400,
  });
}

/**
 * Auth middleware - validates Bearer token on protected endpoints.
 * Supports both:
 * 1. Static token (MCP_AUTH_TOKEN) — for CLI clients like Claude Code
 * 2. OAuth-issued tokens — for browser-capable clients
 * If neither MCP_PASSWORD nor MCP_AUTH_TOKEN is set, auth is disabled (open access).
 */
export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  // If auth is not configured, allow all requests
  if (!isAuthEnabled()) {
    next();
    return;
  }

  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    res.status(401).json({ error: "unauthorized", error_description: "Bearer token required" });
    return;
  }

  const token = authHeader.slice(7);

  // Check static token first
  const staticToken = getStaticToken();
  if (staticToken && token === staticToken) {
    next();
    return;
  }

  // Then check OAuth-issued tokens
  const tokenData = accessTokens.get(token);
  if (tokenData && tokenData.expiresAt > Date.now()) {
    next();
    return;
  }

  accessTokens.delete(token);
  res.status(401).json({ error: "invalid_token", error_description: "Token expired or invalid" });
}

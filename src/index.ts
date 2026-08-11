#!/usr/bin/env node

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { SSEServerTransport } from "@modelcontextprotocol/sdk/server/sse.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";

import express from "express";
import cors from "cors";

import { registerConnectionTools } from "./tools/connection.js";
import { registerCommandTools } from "./tools/command.js";
import { registerUciTools } from "./tools/uci.js";
import { registerNetworkTools } from "./tools/network.js";
import { registerSystemTools } from "./tools/system.js";
import { registerFileTools } from "./tools/file.js";
import { registerPackageTools } from "./tools/package.js";
import {
  oauthProtectedResource,
  oauthAuthorizationServer,
  oauthRegister,
  oauthAuthorize,
  oauthToken,
  requireAuth,
} from "./auth.js";

function createServer(): McpServer {
  const server = new McpServer({
    name: "openwrt-mcp-server",
    version: "1.0.0",
  });

  registerConnectionTools(server);
  registerCommandTools(server);
  registerUciTools(server);
  registerNetworkTools(server);
  registerSystemTools(server);
  registerFileTools(server);
  registerPackageTools(server);

  return server;
}

async function startStdio() {
  const server = createServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("OpenWrt MCP Server running on stdio");
}

async function startHttp() {
  const port = parseInt(process.env.MCP_PORT || "3000", 10);
  const host = process.env.MCP_HOST || "0.0.0.0";

  const app = express();
  app.use(cors());

  // Request logging for debugging
  app.use((req, _res, next) => {
    console.error(`[REQ] ${req.method} ${req.url} | Accept: ${req.headers.accept || "-"} | Auth: ${req.headers.authorization ? "Bearer ***" : "none"} | Content-Type: ${req.headers["content-type"] || "-"}`);
    next();
  });

  // JSON & form parsers only for OAuth routes (NOT for /mcp, /sse, /messages — transports parse body themselves)
  const jsonParser = express.json();
  const formParser = express.urlencoded({ extended: true });

  // --- OAuth 2.0 endpoints ---
  app.get("/.well-known/oauth-protected-resource", oauthProtectedResource);
  app.get("/.well-known/oauth-authorization-server", oauthAuthorizationServer);
  app.post("/oauth/register", jsonParser, oauthRegister);
  app.get("/oauth/authorize", oauthAuthorize);
  app.post("/oauth/authorize", formParser, oauthAuthorize);
  app.post("/oauth/token", jsonParser, formParser, oauthToken);

  // --- Streamable HTTP transport (newer, preferred by Claude Code) ---
  const httpSessions = new Map<string, StreamableHTTPServerTransport>();

  app.post("/mcp", requireAuth, async (req, res) => {
    const sessionId = req.headers["mcp-session-id"] as string | undefined;

    if (sessionId && httpSessions.has(sessionId)) {
      const transport = httpSessions.get(sessionId)!;
      await transport.handleRequest(req, res);
      return;
    }

    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: () => {
        const id = crypto.randomUUID();
        httpSessions.set(id, transport);
        console.error(`[HTTP] Client connected: ${id}`);
        return id;
      },
    });

    transport.onclose = () => {
      if (transport.sessionId) {
        httpSessions.delete(transport.sessionId);
        console.error(`[HTTP] Client disconnected: ${transport.sessionId}`);
      }
    };

    const server = createServer();
    await server.connect(transport);
    await transport.handleRequest(req, res);
  });

  app.get("/mcp", requireAuth, async (req, res) => {
    const sessionId = req.headers["mcp-session-id"] as string | undefined;
    if (sessionId && httpSessions.has(sessionId)) {
      const transport = httpSessions.get(sessionId)!;
      await transport.handleRequest(req, res);
      return;
    }
    res.status(400).json({ error: "Invalid or missing session" });
  });

  app.delete("/mcp", requireAuth, async (req, res) => {
    const sessionId = req.headers["mcp-session-id"] as string | undefined;
    if (sessionId && httpSessions.has(sessionId)) {
      const transport = httpSessions.get(sessionId)!;
      await transport.handleRequest(req, res);
      return;
    }
    res.status(400).json({ error: "Invalid or missing session" });
  });

  // --- SSE transport (legacy, wider compatibility) ---
  const sseSessions = new Map<string, SSEServerTransport>();

  app.get("/sse", requireAuth, async (req, res) => {
    const transport = new SSEServerTransport("/messages", res);
    const sessionId = transport.sessionId;
    sseSessions.set(sessionId, transport);

    const server = createServer();
    await server.connect(transport);

    console.error(`[SSE] Client connected: ${sessionId}`);

    res.on("close", () => {
      sseSessions.delete(sessionId);
      console.error(`[SSE] Client disconnected: ${sessionId}`);
    });
  });

  app.post("/messages", requireAuth, async (req, res) => {
    const sessionId = req.query.sessionId as string;
    const transport = sseSessions.get(sessionId);

    if (!transport) {
      res.status(400).json({ error: "Invalid or expired session" });
      return;
    }

    await transport.handlePostMessage(req, res);
  });

  // --- Health check ---
  app.get("/health", (_req, res) => {
    res.json({
      status: "ok",
      server: "openwrt-mcp-server",
      version: "1.0.0",
      httpSessions: httpSessions.size,
      sseSessions: sseSessions.size,
    });
  });

  app.listen(port, host, () => {
    console.error(`OpenWrt MCP Server running on http://${host}:${port}`);
    console.error(`  Streamable HTTP: http://${host}:${port}/mcp`);
    console.error(`  SSE endpoint:    http://${host}:${port}/sse`);
    console.error(`  Health check:    http://${host}:${port}/health`);
  });
}

async function main() {
  const args = process.argv.slice(2);

  if (args.includes("--http") || args.includes("-H")) {
    await startHttp();
  } else {
    await startStdio();
  }
}

main().catch((err) => {
  console.error("Fatal error:", err);
  process.exit(1);
});

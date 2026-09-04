import { Client, ConnectConfig, ClientChannel } from "ssh2";

export interface RouterConnection {
  host: string;
  port: number;
  username: string;
  password?: string;
  privateKeyPath?: string;
}

let currentConnection: Client | null = null;
let currentConfig: RouterConnection | null = null;

export function getConnectionInfo(): RouterConnection | null {
  return currentConfig;
}

export function isConnected(): boolean {
  return currentConnection !== null;
}

export async function connect(config: RouterConnection): Promise<string> {
  if (currentConnection) {
    currentConnection.end();
    currentConnection = null;
    currentConfig = null;
  }

  return new Promise((resolve, reject) => {
    const conn = new Client();

    const sshConfig: ConnectConfig = {
      host: config.host,
      port: config.port || 22,
      username: config.username,
      readyTimeout: 10000,
      keepaliveInterval: 15000,
      keepaliveCountMax: 3,
    };

    if (config.password) {
      sshConfig.password = config.password;
    }

    if (config.privateKeyPath) {
      const fs = require("fs");
      try {
        sshConfig.privateKey = fs.readFileSync(config.privateKeyPath);
      } catch (err: any) {
        reject(`Failed to read private key: ${err.message}`);
        return;
      }
    }

    conn
      .on("ready", () => {
        currentConnection = conn;
        currentConfig = config;
        resolve(`Connected to ${config.host}:${config.port} as ${config.username}`);
      })
      .on("error", (err) => {
        reject(`SSH connection error: ${err.message}`);
      })
      .on("close", () => {
        if (currentConnection === conn) {
          currentConnection = null;
          currentConfig = null;
        }
      })
      .connect(sshConfig);
  });
}

export async function disconnect(): Promise<string> {
  if (!currentConnection) {
    return "No active connection";
  }
  currentConnection.end();
  currentConnection = null;
  currentConfig = null;
  return "Disconnected";
}

export async function executeCommand(
  command: string,
  timeout: number = 30000
): Promise<{ stdout: string; stderr: string; code: number }> {
  if (!currentConnection) {
    throw new Error("Not connected to any router. Use connect_router first.");
  }

  return new Promise((resolve, reject) => {
    const conn = currentConnection!;
    const timer = setTimeout(() => {
      reject(new Error(`Command timed out after ${timeout}ms: ${command}`));
    }, timeout);

    conn.exec(command, (err, stream: ClientChannel) => {
      if (err) {
        clearTimeout(timer);
        reject(err);
        return;
      }

      let stdout = "";
      let stderr = "";

      stream
        .on("close", (code: number) => {
          clearTimeout(timer);
          resolve({ stdout: stdout.trim(), stderr: stderr.trim(), code: code || 0 });
        })
        .on("data", (data: Buffer) => {
          stdout += data.toString();
        })
        .stderr.on("data", (data: Buffer) => {
          stderr += data.toString();
        });
    });
  });
}

export async function uploadFile(
  localContent: string,
  remotePath: string
): Promise<string> {
  if (!currentConnection) {
    throw new Error("Not connected to any router. Use connect_router first.");
  }

  return uploadViaBase64(localContent, remotePath);
}

export async function downloadFile(remotePath: string, timeout: number = 60000): Promise<string> {
  if (!currentConnection) {
    throw new Error("Not connected to any router. Use connect_router first.");
  }

  // Direct exec without trimming (preserves content exactly)
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`File download timed out after ${timeout}ms: ${remotePath}`));
    }, timeout);

    currentConnection!.exec(`cat '${remotePath}'`, (err, stream: ClientChannel) => {
      if (err) {
        clearTimeout(timer);
        reject(err);
        return;
      }

      const chunks: Buffer[] = [];
      let stderr = "";

      stream
        .on("close", (code: number) => {
          clearTimeout(timer);
          const stdout = Buffer.concat(chunks).toString("utf-8");
          if (code === 0) {
            resolve(stdout);
          } else {
            reject(new Error(stderr || `Failed to read file: ${remotePath}`));
          }
        })
        .on("data", (data: Buffer) => {
          chunks.push(data);
        })
        .stderr.on("data", (data: Buffer) => {
          stderr += data.toString();
        });
    });
  });
}

/**
 * Execute multiple commands in a single shell session for better performance.
 * Returns results in order. Useful for batch file reads.
 */
export async function executeBatch(
  commands: string[],
  timeout: number = 30000
): Promise<{ stdout: string; stderr: string; code: number }[]> {
  if (!currentConnection) {
    throw new Error("Not connected to any router. Use connect_router first.");
  }

  const results: { stdout: string; stderr: string; code: number }[] = [];

  // Execute commands sequentially but reuse the same TCP connection
  // ssh2 multiplexes channels over one connection, so this is already efficient
  const promises = commands.map((cmd) => executeCommand(cmd, timeout));
  const settled = await Promise.allSettled(promises);

  for (const result of settled) {
    if (result.status === "fulfilled") {
      results.push(result.value);
    } else {
      results.push({ stdout: "", stderr: result.reason?.message || "Command failed", code: 1 });
    }
  }

  return results;
}

/**
 * Upload large file: encode as base64 and decode on the router. This avoids the
 * fragile `cat > file` + stdin-pipe pattern, whose channel `close` event never
 * fires reliably under dropbear (causing tool calls to hang until timeout).
 */
export async function uploadLargeFile(
  localContent: string,
  remotePath: string
): Promise<string> {
  if (!currentConnection) {
    throw new Error("Not connected to any router. Use connect_router first.");
  }

  return uploadViaBase64(localContent, remotePath);
}

// Max base64 characters inlined into a single shell command. dropbear/OpenWrt
// handle 500KB+ command lines fine, so this is a conservative safety margin.
const B64_CHUNK_SIZE = 256 * 1024;

async function uploadViaBase64(
  localContent: string,
  remotePath: string
): Promise<string> {
  const buf = Buffer.from(localContent, "utf-8");
  const b64 = buf.toString("base64");

  // Small file: single self-contained command. base64 contains no shell-special
  // characters (A-Za-z0-9+/=), so it is safe to inline inside single quotes.
  if (b64.length <= B64_CHUNK_SIZE) {
    const result = await executeCommand(
      `printf '%s' '${b64}' | base64 -d > '${remotePath}'`,
      60000
    );
    if (result.code !== 0) {
      throw new Error(`File write failed: ${result.stderr || "decode error"}`);
    }
    return `File written to ${remotePath} (${(buf.length / 1024).toFixed(1)}KB)`;
  }

  // Large file: accumulate base64 into a temp file chunk by chunk, then decode
  // and atomically move into place.
  const tmpB64 = `${remotePath}.mcp-b64.${Date.now()}`;
  await executeCommand(`rm -f '${tmpB64}'`).catch(() => {});

  for (let i = 0; i < b64.length; i += B64_CHUNK_SIZE) {
    const chunk = b64.slice(i, i + B64_CHUNK_SIZE);
    const result = await executeCommand(
      `printf '%s' '${chunk}' >> '${tmpB64}'`,
      60000
    );
    if (result.code !== 0) {
      await executeCommand(`rm -f '${tmpB64}'`).catch(() => {});
      throw new Error(
        `File write failed (chunk ${Math.floor(i / B64_CHUNK_SIZE) + 1}): ${result.stderr || "write error"}`
      );
    }
  }

  const tmpOut = `${remotePath}.mcp-out.${Date.now()}`;
  const decode = await executeCommand(
    `base64 -d '${tmpB64}' > '${tmpOut}' && mv '${tmpOut}' '${remotePath}' && rm -f '${tmpB64}'`,
    120000
  );
  if (decode.code !== 0) {
    await executeCommand(`rm -f '${tmpB64}' '${tmpOut}'`).catch(() => {});
    throw new Error(`File write failed (decode): ${decode.stderr || "decode error"}`);
  }

  return `File written to ${remotePath} (${(buf.length / 1024).toFixed(1)}KB)`;
}

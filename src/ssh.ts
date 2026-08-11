import { Client, ConnectConfig, ClientChannel } from "ssh2";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";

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

  // Pipe content directly via SSH exec channel stdin (no SFTP needed)
  return new Promise((resolve, reject) => {
    currentConnection!.exec(`cat > '${remotePath}'`, (err, stream: ClientChannel) => {
      if (err) {
        reject(err);
        return;
      }

      let stderr = "";

      stream.on("close", (code: number) => {
        if (code === 0) {
          resolve(`File written to ${remotePath}`);
        } else {
          reject(new Error(`File write failed (code ${code}): ${stderr}`));
        }
      });

      stream.stderr.on("data", (data: Buffer) => {
        stderr += data.toString();
      });

      // Write content to stdin and close
      stream.end(localContent);
    });
  });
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
 * Upload large file: save to local temp, stream via SSH stdin.
 */
export async function uploadLargeFile(
  localContent: string,
  remotePath: string
): Promise<string> {
  if (!currentConnection) {
    throw new Error("Not connected to any router. Use connect_router first.");
  }

  const tmpFile = path.join(os.tmpdir(), `.mcp_upload_${Date.now()}`);
  try {
    fs.writeFileSync(tmpFile, localContent, "utf-8");

    return await new Promise((resolve, reject) => {
      currentConnection!.exec(`cat > '${remotePath}'`, (err, stream: ClientChannel) => {
        if (err) {
          reject(err);
          return;
        }

        let stderr = "";

        stream.on("close", (code: number) => {
          if (code === 0) {
            resolve(`File written to ${remotePath} (${(fs.statSync(tmpFile).size / 1024).toFixed(1)}KB)`);
          } else {
            reject(new Error(`File write failed (code ${code}): ${stderr}`));
          }
        });

        stream.stderr.on("data", (data: Buffer) => {
          stderr += data.toString();
        });

        const readStream = fs.createReadStream(tmpFile);
        readStream.pipe(stream);
      });
    });
  } finally {
    try { fs.unlinkSync(tmpFile); } catch (_) {}
  }
}

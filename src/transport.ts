/**
 * Transport abstraction layer.
 * Routes executeCommand / uploadFile / downloadFile through either SSH or Serial.
 * All tool modules should import from this file instead of ssh.ts directly.
 */

import {
  executeCommand as sshExecuteCommand,
  uploadFile as sshUploadFile,
  uploadLargeFile as sshUploadLargeFile,
  downloadFile as sshDownloadFile,
  executeBatch as sshExecuteBatch,
  isConnected as isSshConnected,
  getConnectionInfo as getSshConnectionInfo,
} from "./ssh.js";

import {
  serialExecuteCommand,
  isSerialConnected,
  getSerialInfo,
} from "./serial.js";

export type TransportType = "ssh" | "serial" | "none";

let activeTransport: TransportType = "none";

export function getActiveTransport(): TransportType {
  return activeTransport;
}

export function setActiveTransport(transport: TransportType): string {
  if (transport === "ssh" && !isSshConnected()) {
    throw new Error("Cannot switch to SSH: not connected. Use connect_router first.");
  }
  if (transport === "serial" && !isSerialConnected()) {
    throw new Error("Cannot switch to serial: not connected. Use connect_serial first.");
  }
  activeTransport = transport;
  return `Active transport switched to: ${transport}`;
}

/**
 * Auto-detect and set transport when a new connection is made.
 */
export function activateTransport(transport: TransportType) {
  activeTransport = transport;
}

export function deactivateTransport(transport: TransportType) {
  if (activeTransport === transport) {
    // Try to fall back to the other transport
    if (transport === "ssh" && isSerialConnected()) {
      activeTransport = "serial";
    } else if (transport === "serial" && isSshConnected()) {
      activeTransport = "ssh";
    } else {
      activeTransport = "none";
    }
  }
}

/**
 * Get current connection status summary for both transports.
 */
export function getConnectionStatus(): {
  active: TransportType;
  ssh: { connected: boolean; info: any };
  serial: { connected: boolean; info: any };
} {
  return {
    active: activeTransport,
    ssh: {
      connected: isSshConnected(),
      info: getSshConnectionInfo(),
    },
    serial: {
      connected: isSerialConnected(),
      info: getSerialInfo(),
    },
  };
}

// ========== Unified command execution ==========

export async function executeCommand(
  command: string,
  timeout: number = 30000
): Promise<{ stdout: string; stderr: string; code: number }> {
  if (activeTransport === "ssh") {
    return sshExecuteCommand(command, timeout);
  }
  if (activeTransport === "serial") {
    return serialExecuteCommand(command, timeout);
  }
  throw new Error("No active connection. Use connect_router (SSH) or connect_serial first.");
}

export async function uploadFile(
  localContent: string,
  remotePath: string
): Promise<string> {
  if (activeTransport === "ssh") {
    return sshUploadFile(localContent, remotePath);
  }
  if (activeTransport === "serial") {
    // Serial fallback: use echo/printf to write small files, base64 for larger ones
    return serialUploadFallback(localContent, remotePath);
  }
  throw new Error("No active connection.");
}

export async function uploadLargeFile(
  localContent: string,
  remotePath: string
): Promise<string> {
  if (activeTransport === "ssh") {
    return sshUploadLargeFile(localContent, remotePath);
  }
  if (activeTransport === "serial") {
    return serialUploadFallback(localContent, remotePath);
  }
  throw new Error("No active connection.");
}

export async function downloadFile(
  remotePath: string,
  timeout: number = 60000
): Promise<string> {
  if (activeTransport === "ssh") {
    return sshDownloadFile(remotePath, timeout);
  }
  if (activeTransport === "serial") {
    // Use cat over serial
    const result = await serialExecuteCommand(`cat '${remotePath}'`, timeout);
    if (result.code !== 0) {
      throw new Error(result.stderr || `Failed to read file: ${remotePath}`);
    }
    return result.stdout;
  }
  throw new Error("No active connection.");
}

export async function executeBatch(
  commands: string[],
  timeout: number = 30000
): Promise<{ stdout: string; stderr: string; code: number }[]> {
  if (activeTransport === "ssh") {
    return sshExecuteBatch(commands, timeout);
  }
  if (activeTransport === "serial") {
    // Serial: execute sequentially
    const results: { stdout: string; stderr: string; code: number }[] = [];
    for (const cmd of commands) {
      try {
        results.push(await serialExecuteCommand(cmd, timeout));
      } catch (err: any) {
        results.push({ stdout: "", stderr: err.message, code: 1 });
      }
    }
    return results;
  }
  throw new Error("No active connection.");
}

// ========== Serial file upload fallback ==========

async function serialUploadFallback(content: string, remotePath: string): Promise<string> {
  // For small files: use printf line-by-line via serial
  // For larger files: use base64 encoding
  const size = Buffer.byteLength(content);

  if (size > 4096) {
    // Base64 approach: encode content, send as base64, decode on router
    const b64 = Buffer.from(content).toString("base64");
    const chunkSize = 512;
    // Clear target file
    await serialExecuteCommand(`> '${remotePath}'`, 5000);

    // Send base64 in chunks via echo >> tmpfile
    const tmpB64 = `/tmp/.mcp_b64_${Date.now()}`;
    await serialExecuteCommand(`> '${tmpB64}'`, 5000);

    for (let i = 0; i < b64.length; i += chunkSize) {
      const chunk = b64.substring(i, i + chunkSize);
      await serialExecuteCommand(`echo -n '${chunk}' >> '${tmpB64}'`, 10000);
    }

    // Decode on router
    const decResult = await serialExecuteCommand(
      `base64 -d '${tmpB64}' > '${remotePath}' && rm -f '${tmpB64}' && echo OK`,
      15000
    );
    if (!decResult.stdout.includes("OK")) {
      throw new Error(`Serial file upload (base64) failed: ${decResult.stderr}`);
    }
    return `File written to ${remotePath} via serial (${(size / 1024).toFixed(1)}KB, base64)`;
  }

  // Small file: use cat << 'EOF'
  const escaped = content.replace(/\\/g, "\\\\");
  const result = await serialExecuteCommand(
    `cat << 'MCPEOF' > '${remotePath}'\n${escaped}\nMCPEOF`,
    15000
  );
  if (result.code !== 0 && result.code !== -1) {
    throw new Error(`Serial file write failed: ${result.stderr}`);
  }
  return `File written to ${remotePath} via serial (${size} bytes)`;
}

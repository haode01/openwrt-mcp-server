import { SerialPort } from "serialport";

export interface SerialConfig {
  port: string;       // e.g. "COM3" or "/dev/ttyUSB0"
  baudRate: number;   // e.g. 115200
  prompt?: string;    // shell prompt suffix to detect command completion, default "# "
}

let currentSerial: SerialPort | null = null;
let currentSerialConfig: SerialConfig | null = null;

// Circular log buffer for all serial output
const LOG_MAX_LINES = 2000;
let serialLog: string[] = [];
let partialLine = "";

// Default prompt pattern: line ending with "# " or "$ "
const DEFAULT_PROMPT = "# ";

function getPrompt(): string {
  return currentSerialConfig?.prompt || DEFAULT_PROMPT;
}

function appendToLog(data: string) {
  // Accumulate partial lines and split on newlines
  const text = partialLine + data;
  const lines = text.split("\n");
  partialLine = lines.pop() || "";

  for (const line of lines) {
    serialLog.push(line);
  }

  // Trim log buffer
  if (serialLog.length > LOG_MAX_LINES) {
    serialLog = serialLog.slice(-LOG_MAX_LINES);
  }
}

export function getSerialInfo(): SerialConfig | null {
  return currentSerialConfig;
}

export function isSerialConnected(): boolean {
  return currentSerial !== null && currentSerial.isOpen;
}

export async function serialConnect(config: SerialConfig): Promise<string> {
  // Close existing connection
  if (currentSerial && currentSerial.isOpen) {
    await new Promise<void>((resolve) => {
      currentSerial!.close(() => resolve());
    });
    currentSerial = null;
    currentSerialConfig = null;
  }

  // Reset log
  serialLog = [];
  partialLine = "";

  return new Promise((resolve, reject) => {
    const port = new SerialPort({
      path: config.port,
      baudRate: config.baudRate || 115200,
      dataBits: 8,
      parity: "none",
      stopBits: 1,
      autoOpen: false,
    });

    port.on("data", (data: Buffer) => {
      appendToLog(data.toString("utf-8"));
    });

    port.on("error", (err) => {
      console.error(`[Serial] Error: ${err.message}`);
    });

    port.on("close", () => {
      if (currentSerial === port) {
        currentSerial = null;
        currentSerialConfig = null;
      }
    });

    port.open((err) => {
      if (err) {
        reject(`Serial port open failed: ${err.message}`);
        return;
      }
      currentSerial = port;
      currentSerialConfig = config;
      resolve(`Connected to serial port ${config.port} at ${config.baudRate} baud`);
    });
  });
}

export async function serialDisconnect(): Promise<string> {
  if (!currentSerial || !currentSerial.isOpen) {
    return "No active serial connection";
  }
  return new Promise((resolve) => {
    currentSerial!.close(() => {
      currentSerial = null;
      currentSerialConfig = null;
      resolve("Serial disconnected");
    });
  });
}

/**
 * Execute a command over serial and wait for the shell prompt to return.
 * Returns stdout (output between command echo and next prompt).
 */
export async function serialExecuteCommand(
  command: string,
  timeout: number = 30000
): Promise<{ stdout: string; stderr: string; code: number }> {
  if (!currentSerial || !currentSerial.isOpen) {
    throw new Error("Not connected to any serial port. Use connect_serial first.");
  }

  const prompt = getPrompt();

  return new Promise((resolve, reject) => {
    let output = "";
    let settled = false;

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        cleanup();
        // Return what we have so far instead of rejecting
        resolve({
          stdout: cleanOutput(output, command, prompt),
          stderr: `[timeout after ${timeout}ms, partial output returned]`,
          code: -1,
        });
      }
    }, timeout);

    const onData = (data: Buffer) => {
      const chunk = data.toString("utf-8");
      output += chunk;

      // Check if prompt appeared (command finished)
      if (output.includes(prompt) && output.indexOf(prompt) > command.length) {
        // Make sure we're past the initial command echo
        const afterCmd = output.substring(output.indexOf("\n") + 1);
        if (afterCmd.trimEnd().endsWith(prompt.trimEnd())) {
          if (!settled) {
            settled = true;
            clearTimeout(timer);
            cleanup();
            resolve({
              stdout: cleanOutput(output, command, prompt),
              stderr: "",
              code: 0,
            });
          }
        }
      }
    };

    const cleanup = () => {
      currentSerial?.removeListener("data", onData);
    };

    currentSerial!.on("data", onData);

    // Send command
    currentSerial!.write(command + "\n", (err) => {
      if (err && !settled) {
        settled = true;
        clearTimeout(timer);
        cleanup();
        reject(new Error(`Serial write failed: ${err.message}`));
      }
    });
  });
}

/**
 * Write raw data to serial port (no command parsing, no prompt waiting).
 */
export async function serialWrite(data: string): Promise<string> {
  if (!currentSerial || !currentSerial.isOpen) {
    throw new Error("Not connected to any serial port. Use connect_serial first.");
  }

  return new Promise((resolve, reject) => {
    currentSerial!.write(data, (err) => {
      if (err) {
        reject(new Error(`Serial write failed: ${err.message}`));
      } else {
        resolve(`Wrote ${data.length} chars to serial`);
      }
    });
  });
}

/**
 * Get recent serial output log lines.
 */
export function getSerialLog(lines?: number): string {
  // Flush partial line
  const allLines = [...serialLog];
  if (partialLine) {
    allLines.push(partialLine);
  }

  if (!lines || lines >= allLines.length) {
    return allLines.join("\n");
  }
  return allLines.slice(-lines).join("\n");
}

/**
 * Clear the serial output log buffer.
 */
export function clearSerialLog(): void {
  serialLog = [];
  partialLine = "";
}

/**
 * List available serial ports on the system.
 */
export async function listSerialPorts(): Promise<string> {
  const ports = await SerialPort.list();
  if (ports.length === 0) {
    return "No serial ports found";
  }
  return ports
    .map((p) => {
      let info = p.path;
      if (p.manufacturer) info += ` (${p.manufacturer})`;
      if (p.serialNumber) info += ` [SN: ${p.serialNumber}]`;
      if (p.vendorId) info += ` VID:${p.vendorId}`;
      if (p.productId) info += ` PID:${p.productId}`;
      return info;
    })
    .join("\n");
}

/**
 * Clean raw serial output: remove command echo and trailing prompt.
 */
function cleanOutput(raw: string, command: string, prompt: string): string {
  let lines = raw.split("\n");

  // Remove first line (command echo)
  if (lines.length > 0 && lines[0].includes(command)) {
    lines = lines.slice(1);
  }

  // Remove last line if it's the prompt
  if (lines.length > 0 && lines[lines.length - 1].trimEnd().endsWith(prompt.trimEnd())) {
    lines = lines.slice(0, -1);
  }

  return lines.join("\n").trim();
}

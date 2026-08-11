import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { connect, disconnect } from "../ssh.js";
import {
  serialConnect,
  serialDisconnect,
  serialWrite,
  getSerialLog,
  clearSerialLog,
  listSerialPorts,
} from "../serial.js";
import {
  getActiveTransport,
  setActiveTransport,
  activateTransport,
  deactivateTransport,
  getConnectionStatus,
} from "../transport.js";

export function registerConnectionTools(server: McpServer) {
  // ========== SSH ==========
  server.tool(
    "connect_router",
    "Connect to an OpenWrt router via SSH. Must be called before using any other tools.",
    {
      host: z.string().describe("Router IP address or hostname"),
      port: z.number().default(22).describe("SSH port (default: 22)"),
      username: z.string().default("root").describe("SSH username (default: root)"),
      password: z.string().optional().describe("SSH password"),
      privateKeyPath: z.string().optional().describe("Path to SSH private key file"),
    },
    async ({ host, port, username, password, privateKeyPath }) => {
      try {
        const result = await connect({ host, port, username, password, privateKeyPath });
        activateTransport("ssh");
        return { content: [{ type: "text", text: `${result}\nActive transport: ssh` }] };
      } catch (err: any) {
        return { content: [{ type: "text", text: `Connection failed: ${err}` }], isError: true };
      }
    }
  );

  server.tool(
    "disconnect_router",
    "Disconnect from the currently connected OpenWrt router (SSH).",
    {},
    async () => {
      const result = await disconnect();
      deactivateTransport("ssh");
      return { content: [{ type: "text", text: `${result}\nActive transport: ${getActiveTransport()}` }] };
    }
  );

  // ========== Serial ==========
  server.tool(
    "connect_serial",
    "Connect to an OpenWrt router via serial port (UART/COM). Useful for boot logs, recovery, and low-level debugging.",
    {
      port: z.string().describe("Serial port path (e.g., 'COM3' on Windows, '/dev/ttyUSB0' on Linux)"),
      baudRate: z.number().default(115200).describe("Baud rate (default: 115200)"),
      prompt: z.string().default("# ").describe("Shell prompt suffix to detect command completion (default: '# ')"),
    },
    async ({ port, baudRate, prompt }) => {
      try {
        const result = await serialConnect({ port, baudRate, prompt });
        activateTransport("serial");
        return { content: [{ type: "text", text: `${result}\nActive transport: serial` }] };
      } catch (err: any) {
        return { content: [{ type: "text", text: `Serial connection failed: ${err}` }], isError: true };
      }
    }
  );

  server.tool(
    "disconnect_serial",
    "Disconnect from the serial port.",
    {},
    async () => {
      const result = await serialDisconnect();
      deactivateTransport("serial");
      return { content: [{ type: "text", text: `${result}\nActive transport: ${getActiveTransport()}` }] };
    }
  );

  server.tool(
    "list_serial_ports",
    "List available serial ports on the system.",
    {},
    async () => {
      try {
        const result = await listSerialPorts();
        return { content: [{ type: "text", text: result }] };
      } catch (err: any) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );

  server.tool(
    "serial_log",
    "Read the serial port output buffer. Captures all serial output including boot messages, kernel logs, and command output.",
    {
      lines: z.number().optional().describe("Number of recent lines to return. Omit to return all buffered output."),
      clear: z.boolean().default(false).describe("If true, clear the log buffer after reading."),
    },
    async ({ lines, clear }) => {
      const log = getSerialLog(lines);
      if (clear) {
        clearSerialLog();
      }
      return {
        content: [{
          type: "text",
          text: log || "(serial log is empty)",
        }],
      };
    }
  );

  server.tool(
    "serial_write",
    "Write raw data directly to the serial port. Use for sending special key sequences, break signals, or interacting with bootloaders.",
    {
      data: z.string().describe("Raw data to write to the serial port"),
      newline: z.boolean().default(true).describe("If true, append '\\n' after the data (default: true)"),
    },
    async ({ data, newline }) => {
      try {
        const toSend = newline ? data + "\n" : data;
        const result = await serialWrite(toSend);
        return { content: [{ type: "text", text: result }] };
      } catch (err: any) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );

  // ========== Transport Switching ==========
  server.tool(
    "switch_transport",
    "Switch the active transport between SSH and serial. Both connections can be maintained simultaneously — this controls which one is used for command execution.",
    {
      transport: z.enum(["ssh", "serial"]).describe("Transport to activate"),
    },
    async ({ transport }) => {
      try {
        const result = setActiveTransport(transport);
        return { content: [{ type: "text", text: result }] };
      } catch (err: any) {
        return { content: [{ type: "text", text: `Switch failed: ${err.message}` }], isError: true };
      }
    }
  );

  // ========== Status ==========
  server.tool(
    "connection_status",
    "Check the current connection status to the router. Shows SSH, serial, and active transport info.",
    {},
    async () => {
      const status = getConnectionStatus();
      let text = `Active transport: ${status.active}\n\n`;

      text += `SSH: ${status.ssh.connected ? "Connected" : "Not connected"}`;
      if (status.ssh.connected && status.ssh.info) {
        text += ` (${status.ssh.info.host}:${status.ssh.info.port} as ${status.ssh.info.username})`;
      }
      text += "\n";

      text += `Serial: ${status.serial.connected ? "Connected" : "Not connected"}`;
      if (status.serial.connected && status.serial.info) {
        text += ` (${status.serial.info.port} @ ${status.serial.info.baudRate} baud)`;
      }

      return { content: [{ type: "text", text }] };
    }
  );
}

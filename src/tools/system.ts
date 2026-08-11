import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { executeCommand } from "../transport.js";

export function registerSystemTools(server: McpServer) {
  server.tool(
    "system_info",
    "Get comprehensive system information from the OpenWrt router.",
    {},
    async () => {
      try {
        const commands = [
          "cat /etc/openwrt_release 2>/dev/null || cat /etc/os-release",
          "uname -a",
          "uptime",
          "free -m 2>/dev/null || cat /proc/meminfo | head -5",
          "df -h",
          "cat /proc/cpuinfo | head -10",
        ];
        const results = await Promise.all(commands.map((c) => executeCommand(c)));
        const labels = [
          "=== OpenWrt Release ===",
          "=== Kernel ===",
          "=== Uptime ===",
          "=== Memory ===",
          "=== Disk Usage ===",
          "=== CPU Info ===",
        ];
        const text = results
          .map((r, i) => `${labels[i]}\n${r.stdout || "(N/A)"}`)
          .join("\n\n");
        return { content: [{ type: "text", text }] };
      } catch (err: any) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );

  server.tool(
    "system_log",
    "Read the system log (logread) with optional filtering.",
    {
      lines: z.number().default(50).describe("Number of recent log lines to fetch"),
      filter: z.string().optional().describe("Filter string to grep for in logs"),
    },
    async ({ lines, filter }) => {
      try {
        let cmd = `logread | tail -n ${lines}`;
        if (filter) {
          cmd = `logread | grep -i '${filter}' | tail -n ${lines}`;
        }
        const result = await executeCommand(cmd);
        return { content: [{ type: "text", text: result.stdout || "(no log entries)" }] };
      } catch (err: any) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );

  server.tool(
    "kernel_log",
    "Read the kernel log (dmesg).",
    {
      lines: z.number().default(50).describe("Number of recent kernel log lines"),
    },
    async ({ lines }) => {
      try {
        const result = await executeCommand(`dmesg | tail -n ${lines}`);
        return { content: [{ type: "text", text: result.stdout || "(no kernel log entries)" }] };
      } catch (err: any) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );

  server.tool(
    "process_list",
    "List running processes on the router.",
    {},
    async () => {
      try {
        const result = await executeCommand("ps w");
        return { content: [{ type: "text", text: result.stdout }] };
      } catch (err: any) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );

  server.tool(
    "service_list",
    "List available init.d services and their status.",
    {},
    async () => {
      try {
        const result = await executeCommand(
          "for s in /etc/init.d/*; do name=$(basename $s); enabled='disabled'; $s enabled && enabled='enabled'; echo \"$name: $enabled\"; done"
        );
        return { content: [{ type: "text", text: result.stdout || "(no services)" }] };
      } catch (err: any) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );

  server.tool(
    "service_action",
    "Perform an action on an init.d service (start, stop, restart, enable, disable).",
    {
      service: z.string().describe("Service name (e.g., 'network', 'firewall', 'dnsmasq')"),
      action: z
        .enum(["start", "stop", "restart", "enable", "disable", "reload"])
        .describe("Action to perform"),
    },
    async ({ service, action }) => {
      try {
        const result = await executeCommand(`/etc/init.d/${service} ${action}`, 30000);
        let text = `Service ${service}: ${action} executed`;
        if (result.stderr) text += `\n${result.stderr}`;
        if (result.stdout) text += `\n${result.stdout}`;
        return { content: [{ type: "text", text }] };
      } catch (err: any) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );

  server.tool(
    "system_reboot",
    "Reboot the OpenWrt router. WARNING: This will disconnect the SSH session.",
    {
      delay: z.number().default(0).describe("Delay in seconds before reboot (default: 0)"),
    },
    async ({ delay }) => {
      try {
        const cmd = delay > 0 ? `sleep ${delay} && reboot &` : "reboot";
        await executeCommand(cmd);
        const msg = delay > 0
          ? `Router will reboot in ${delay} seconds. SSH connection will be lost.`
          : "Router is rebooting. SSH connection will be lost.";
        return { content: [{ type: "text", text: msg }] };
      } catch (err: any) {
        return { content: [{ type: "text", text: `Reboot command sent (connection may already be lost)` }] };
      }
    }
  );

  server.tool(
    "cron_list",
    "List current crontab entries on the router.",
    {},
    async () => {
      try {
        const result = await executeCommand("crontab -l 2>/dev/null || echo '(no crontab)'");
        return { content: [{ type: "text", text: result.stdout }] };
      } catch (err: any) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );
}

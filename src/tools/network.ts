import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { executeCommand } from "../transport.js";

export function registerNetworkTools(server: McpServer) {
  server.tool(
    "network_interfaces",
    "List all network interfaces and their status on the OpenWrt router.",
    {},
    async () => {
      try {
        const result = await executeCommand("ip -brief addr show");
        return { content: [{ type: "text", text: result.stdout || "(no interfaces)" }] };
      } catch (err: any) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );

  server.tool(
    "network_status",
    "Get the status of a specific UCI network interface using netifd.",
    {
      interface: z
        .string()
        .default("lan")
        .describe("Interface name as defined in UCI (e.g., 'lan', 'wan', 'wan6')"),
    },
    async ({ interface: iface }) => {
      try {
        const result = await executeCommand(
          `ubus call network.interface.${iface} status 2>/dev/null || echo '{"error":"interface not found"}'`
        );
        return { content: [{ type: "text", text: result.stdout }] };
      } catch (err: any) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );

  server.tool(
    "wifi_status",
    "Get wireless radio and interface status.",
    {},
    async () => {
      try {
        const result = await executeCommand("ubus call network.wireless status 2>/dev/null || wifi status");
        return { content: [{ type: "text", text: result.stdout || "(no wireless info)" }] };
      } catch (err: any) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );

  server.tool(
    "wifi_scan",
    "Scan for nearby wireless networks.",
    {
      device: z.string().default("radio0").describe("Radio device name (e.g., 'radio0')"),
    },
    async ({ device }) => {
      try {
        const result = await executeCommand(`iwinfo ${device} scan`, 15000);
        return { content: [{ type: "text", text: result.stdout || "(no networks found)" }] };
      } catch (err: any) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );

  server.tool(
    "connected_clients",
    "List currently connected network clients (DHCP leases and ARP table).",
    {},
    async () => {
      try {
        const [dhcp, arp] = await Promise.all([
          executeCommand("cat /tmp/dhcp.leases 2>/dev/null || echo '(no DHCP leases file)'"),
          executeCommand("cat /proc/net/arp"),
        ]);
        let text = "=== DHCP Leases ===\n" + (dhcp.stdout || "(empty)");
        text += "\n\n=== ARP Table ===\n" + (arp.stdout || "(empty)");
        return { content: [{ type: "text", text }] };
      } catch (err: any) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );

  server.tool(
    "network_restart",
    "Restart the network service or a specific interface.",
    {
      interface: z
        .string()
        .optional()
        .describe("Specific interface to restart (omit to restart all networking)"),
    },
    async ({ interface: iface }) => {
      try {
        const cmd = iface ? `ifup ${iface}` : "/etc/init.d/network restart";
        const result = await executeCommand(cmd, 30000);
        const text = iface
          ? `Interface ${iface} restarted`
          : "Network service restarted";
        return {
          content: [
            { type: "text", text: result.stderr ? `${text}\n${result.stderr}` : text },
          ],
        };
      } catch (err: any) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );

  server.tool(
    "firewall_status",
    "Show the current firewall rules and zones.",
    {},
    async () => {
      try {
        const result = await executeCommand("fw4 print 2>/dev/null || fw3 print 2>/dev/null || iptables -L -n -v 2>/dev/null");
        return { content: [{ type: "text", text: result.stdout || "(no firewall info)" }] };
      } catch (err: any) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );

  server.tool(
    "ping_test",
    "Ping a host from the router to test connectivity.",
    {
      host: z.string().describe("Host to ping (IP or domain)"),
      count: z.number().default(4).describe("Number of ping packets (default: 4)"),
    },
    async ({ host, count }) => {
      try {
        const result = await executeCommand(`ping -c ${count} -W 5 ${host}`, 30000);
        return { content: [{ type: "text", text: result.stdout || result.stderr || "No response" }] };
      } catch (err: any) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );

  server.tool(
    "dns_lookup",
    "Perform DNS lookup from the router.",
    {
      domain: z.string().describe("Domain name to look up"),
    },
    async ({ domain }) => {
      try {
        const result = await executeCommand(`nslookup ${domain} 2>&1 || echo 'nslookup not available'`);
        return { content: [{ type: "text", text: result.stdout }] };
      } catch (err: any) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );

  server.tool(
    "route_table",
    "Show the routing table.",
    {},
    async () => {
      try {
        const result = await executeCommand("ip route show");
        return { content: [{ type: "text", text: result.stdout || "(empty routing table)" }] };
      } catch (err: any) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );
}

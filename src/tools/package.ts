import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { executeCommand } from "../transport.js";

export function registerPackageTools(server: McpServer) {
  server.tool(
    "opkg_update",
    "Update the opkg package lists from configured repositories.",
    {},
    async () => {
      try {
        const result = await executeCommand("opkg update", 60000);
        return { content: [{ type: "text", text: result.stdout || result.stderr || "Update complete" }] };
      } catch (err: any) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );

  server.tool(
    "opkg_list",
    "List available or installed packages.",
    {
      filter: z.string().optional().describe("Filter string to search package names"),
      installed_only: z
        .boolean()
        .default(false)
        .describe("If true, only show installed packages"),
    },
    async ({ filter, installed_only }) => {
      try {
        let cmd = installed_only ? "opkg list-installed" : "opkg list";
        if (filter) {
          cmd += ` | grep -i '${filter}'`;
        }
        const result = await executeCommand(cmd, 30000);
        return { content: [{ type: "text", text: result.stdout || "(no packages found)" }] };
      } catch (err: any) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );

  server.tool(
    "opkg_install",
    "Install a package via opkg.",
    {
      package_name: z.string().describe("Package name to install"),
    },
    async ({ package_name }) => {
      try {
        const result = await executeCommand(`opkg install ${package_name}`, 120000);
        let text = result.stdout || "";
        if (result.stderr) text += `\n${result.stderr}`;
        return { content: [{ type: "text", text: text || "Install complete" }] };
      } catch (err: any) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );

  server.tool(
    "opkg_remove",
    "Remove an installed package via opkg.",
    {
      package_name: z.string().describe("Package name to remove"),
    },
    async ({ package_name }) => {
      try {
        const result = await executeCommand(`opkg remove ${package_name}`, 60000);
        let text = result.stdout || "";
        if (result.stderr) text += `\n${result.stderr}`;
        return { content: [{ type: "text", text: text || "Remove complete" }] };
      } catch (err: any) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );

  server.tool(
    "opkg_info",
    "Show detailed information about a package.",
    {
      package_name: z.string().describe("Package name to get info for"),
    },
    async ({ package_name }) => {
      try {
        const result = await executeCommand(`opkg info ${package_name}`);
        return { content: [{ type: "text", text: result.stdout || "(package not found)" }] };
      } catch (err: any) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );

  server.tool(
    "opkg_upgradable",
    "List packages that have upgrades available.",
    {},
    async () => {
      try {
        const result = await executeCommand("opkg list-upgradable", 30000);
        return { content: [{ type: "text", text: result.stdout || "(no upgradable packages)" }] };
      } catch (err: any) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );
}

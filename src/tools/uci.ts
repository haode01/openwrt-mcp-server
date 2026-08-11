import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { executeCommand } from "../transport.js";

export function registerUciTools(server: McpServer) {
  server.tool(
    "uci_show",
    "Show UCI configuration. Can show all configs, a specific config, or a specific section/option.",
    {
      config: z
        .string()
        .optional()
        .describe("Config name (e.g., 'network', 'wireless', 'firewall'). Omit to show all."),
      section: z.string().optional().describe("Section name within the config"),
      option: z.string().optional().describe("Option name within the section"),
    },
    async ({ config, section, option }) => {
      try {
        let path = "";
        if (config) {
          path = config;
          if (section) {
            path += `.${section}`;
            if (option) path += `.${option}`;
          }
        }
        const cmd = path ? `uci show ${path}` : "uci show";
        const result = await executeCommand(cmd);
        if (result.code !== 0) {
          return { content: [{ type: "text", text: result.stderr || "UCI command failed" }], isError: true };
        }
        return { content: [{ type: "text", text: result.stdout || "(empty)" }] };
      } catch (err: any) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );

  server.tool(
    "uci_get",
    "Get a specific UCI option value.",
    {
      path: z.string().describe("UCI path in format: config.section.option (e.g., 'network.lan.ipaddr')"),
    },
    async ({ path }) => {
      try {
        const result = await executeCommand(`uci get ${path}`);
        if (result.code !== 0) {
          return { content: [{ type: "text", text: result.stderr || "UCI get failed" }], isError: true };
        }
        return { content: [{ type: "text", text: result.stdout }] };
      } catch (err: any) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );

  server.tool(
    "uci_set",
    "Set a UCI option value.",
    {
      path: z.string().describe("UCI path in format: config.section.option (e.g., 'network.lan.ipaddr')"),
      value: z.string().describe("Value to set"),
    },
    async ({ path, value }) => {
      try {
        const result = await executeCommand(`uci set ${path}='${value}'`);
        if (result.code !== 0) {
          return { content: [{ type: "text", text: result.stderr || "UCI set failed" }], isError: true };
        }
        return { content: [{ type: "text", text: `Set ${path} = ${value}` }] };
      } catch (err: any) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );

  server.tool(
    "uci_add",
    "Add an anonymous UCI section of a given type to a config.",
    {
      config: z.string().describe("Config name (e.g., 'firewall')"),
      type: z.string().describe("Section type (e.g., 'rule')"),
    },
    async ({ config, type }) => {
      try {
        const result = await executeCommand(`uci add ${config} ${type}`);
        if (result.code !== 0) {
          return { content: [{ type: "text", text: result.stderr || "UCI add failed" }], isError: true };
        }
        return { content: [{ type: "text", text: `Added section: ${result.stdout}` }] };
      } catch (err: any) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );

  server.tool(
    "uci_delete",
    "Delete a UCI section or option.",
    {
      path: z.string().describe("UCI path to delete (e.g., 'network.wan2' or 'network.lan.dns')"),
    },
    async ({ path }) => {
      try {
        const result = await executeCommand(`uci delete ${path}`);
        if (result.code !== 0) {
          return { content: [{ type: "text", text: result.stderr || "UCI delete failed" }], isError: true };
        }
        return { content: [{ type: "text", text: `Deleted: ${path}` }] };
      } catch (err: any) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );

  server.tool(
    "uci_add_list",
    "Add an item to a UCI list option.",
    {
      path: z.string().describe("UCI path (e.g., 'network.lan.dns')"),
      value: z.string().describe("Value to add to the list"),
    },
    async ({ path, value }) => {
      try {
        const result = await executeCommand(`uci add_list ${path}='${value}'`);
        if (result.code !== 0) {
          return { content: [{ type: "text", text: result.stderr || "UCI add_list failed" }], isError: true };
        }
        return { content: [{ type: "text", text: `Added '${value}' to list ${path}` }] };
      } catch (err: any) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );

  server.tool(
    "uci_del_list",
    "Remove an item from a UCI list option.",
    {
      path: z.string().describe("UCI path (e.g., 'network.lan.dns')"),
      value: z.string().describe("Value to remove from the list"),
    },
    async ({ path, value }) => {
      try {
        const result = await executeCommand(`uci del_list ${path}='${value}'`);
        if (result.code !== 0) {
          return { content: [{ type: "text", text: result.stderr || "UCI del_list failed" }], isError: true };
        }
        return { content: [{ type: "text", text: `Removed '${value}' from list ${path}` }] };
      } catch (err: any) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );

  server.tool(
    "uci_commit",
    "Commit pending UCI changes to make them persistent. Optionally restart the affected service.",
    {
      config: z.string().optional().describe("Config name to commit (omit to commit all pending changes)"),
      restart_service: z
        .string()
        .optional()
        .describe("Service name to restart after commit (e.g., 'network', 'firewall')"),
    },
    async ({ config, restart_service }) => {
      try {
        const commitCmd = config ? `uci commit ${config}` : "uci commit";
        const result = await executeCommand(commitCmd);
        if (result.code !== 0) {
          return { content: [{ type: "text", text: result.stderr || "UCI commit failed" }], isError: true };
        }

        let text = config ? `Committed changes to ${config}` : "Committed all pending changes";

        if (restart_service) {
          const restartResult = await executeCommand(`/etc/init.d/${restart_service} restart`);
          if (restartResult.code !== 0) {
            text += `\nWarning: Failed to restart ${restart_service}: ${restartResult.stderr}`;
          } else {
            text += `\nRestarted service: ${restart_service}`;
          }
        }

        return { content: [{ type: "text", text }] };
      } catch (err: any) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );

  server.tool(
    "uci_changes",
    "Show pending (uncommitted) UCI changes.",
    {
      config: z.string().optional().describe("Config name to check (omit for all configs)"),
    },
    async ({ config }) => {
      try {
        const cmd = config ? `uci changes ${config}` : "uci changes";
        const result = await executeCommand(cmd);
        if (result.code !== 0) {
          return { content: [{ type: "text", text: result.stderr || "UCI changes failed" }], isError: true };
        }
        return { content: [{ type: "text", text: result.stdout || "(no pending changes)" }] };
      } catch (err: any) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );

  server.tool(
    "uci_revert",
    "Revert pending UCI changes.",
    {
      path: z.string().describe("UCI path to revert (e.g., 'network' or 'network.lan')"),
    },
    async ({ path }) => {
      try {
        const result = await executeCommand(`uci revert ${path}`);
        if (result.code !== 0) {
          return { content: [{ type: "text", text: result.stderr || "UCI revert failed" }], isError: true };
        }
        return { content: [{ type: "text", text: `Reverted: ${path}` }] };
      } catch (err: any) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );
}

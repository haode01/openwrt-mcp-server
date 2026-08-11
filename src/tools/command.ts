import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { executeCommand } from "../transport.js";

export function registerCommandTools(server: McpServer) {
  server.tool(
    "run_command",
    "Execute a shell command on the OpenWrt router. Use for any command-line operation not covered by specialized tools.",
    {
      command: z.string().describe("The shell command to execute"),
      timeout: z
        .number()
        .default(30000)
        .describe("Command timeout in milliseconds (default: 30000)"),
    },
    async ({ command, timeout }) => {
      try {
        const result = await executeCommand(command, timeout);
        let text = "";
        if (result.stdout) text += result.stdout;
        if (result.stderr) text += `\n[STDERR]\n${result.stderr}`;
        text += `\n[Exit Code: ${result.code}]`;
        return { content: [{ type: "text", text: text.trim() }] };
      } catch (err: any) {
        return {
          content: [{ type: "text", text: `Command failed: ${err.message}` }],
          isError: true,
        };
      }
    }
  );
}

import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { executeCommand, uploadFile, uploadLargeFile, downloadFile, executeBatch } from "../transport.js";

// ========== File Change History ==========
interface FileChangeRecord {
  timestamp: string;
  operation: "write" | "patch" | "sed" | "chmod" | "delete";
  summary: string;
  details?: string;  // e.g. sed expressions, patch hunks, or content snippet
}

const fileHistory: Map<string, FileChangeRecord[]> = new Map();
const MAX_HISTORY_PER_FILE = 50;

function recordFileChange(
  filePath: string,
  operation: FileChangeRecord["operation"],
  summary: string,
  details?: string
) {
  const records = fileHistory.get(filePath) || [];
  records.push({
    timestamp: new Date().toISOString(),
    operation,
    summary,
    details: details ? (details.length > 2048 ? details.substring(0, 2048) + "\n...(truncated)" : details) : undefined,
  });
  // Keep only the last N records per file
  if (records.length > MAX_HISTORY_PER_FILE) {
    records.splice(0, records.length - MAX_HISTORY_PER_FILE);
  }
  fileHistory.set(filePath, records);
}

interface DiffHunk {
  oldStart: number;
  oldCount: number;
  newStart: number;
  newCount: number;
  oldLines: string[];  // lines expected in original (context + removed)
  newLines: string[];  // lines for the result (context + added)
}

function parseUnifiedDiff(patch: string): DiffHunk[] {
  const lines = patch.split("\n");
  const hunks: DiffHunk[] = [];
  let i = 0;

  while (i < lines.length) {
    // Skip --- / +++ headers and other non-hunk lines
    const hunkMatch = lines[i].match(/^@@\s+-(\d+)(?:,(\d+))?\s+\+(\d+)(?:,(\d+))?\s+@@/);
    if (!hunkMatch) {
      i++;
      continue;
    }

    const oldStart = parseInt(hunkMatch[1]);
    const oldCount = hunkMatch[2] !== undefined ? parseInt(hunkMatch[2]) : 1;
    const newStart = parseInt(hunkMatch[3]);
    const newCount = hunkMatch[4] !== undefined ? parseInt(hunkMatch[4]) : 1;

    const oldLines: string[] = [];
    const newLines: string[] = [];
    i++;

    while (i < lines.length && !lines[i].startsWith("@@")) {
      const line = lines[i];
      if (line.startsWith("-")) {
        oldLines.push(line.substring(1));
      } else if (line.startsWith("+")) {
        newLines.push(line.substring(1));
      } else if (line.startsWith(" ") || line === "") {
        // Context line (or empty line treated as context)
        const content = line.startsWith(" ") ? line.substring(1) : line;
        oldLines.push(content);
        newLines.push(content);
      } else if (line.startsWith("\\")) {
        // "\ No newline at end of file" — skip
      } else {
        // Unknown line — treat as context
        oldLines.push(line);
        newLines.push(line);
      }
      i++;
    }

    hunks.push({ oldStart, oldCount, newStart, newCount, oldLines, newLines });
  }

  return hunks;
}

function verifyContext(fileLines: string[], hunk: DiffHunk): string | null {
  const startIdx = hunk.oldStart - 1;

  if (startIdx < 0 || startIdx + hunk.oldLines.length > fileLines.length) {
    return `Line range out of bounds: file has ${fileLines.length} lines, hunk expects lines ${hunk.oldStart}-${hunk.oldStart + hunk.oldLines.length - 1}`;
  }

  for (let i = 0; i < hunk.oldLines.length; i++) {
    const expected = hunk.oldLines[i];
    const actual = fileLines[startIdx + i];
    if (expected !== actual) {
      return `Context mismatch at line ${hunk.oldStart + i}:\n  expected: ${JSON.stringify(expected)}\n  actual:   ${JSON.stringify(actual)}`;
    }
  }

  return null;
}

export function registerFileTools(server: McpServer) {
  server.tool(
    "file_read",
    "Read the contents of a file on the OpenWrt router. For large files, use offset and limit to read in chunks. Returns file metadata (total lines and size) alongside content.",
    {
      path: z.string().describe("Absolute path to the file on the router"),
      offset: z
        .number()
        .optional()
        .describe("1-indexed starting line number. Omit to start from beginning."),
      limit: z
        .number()
        .optional()
        .describe("Number of lines to read from offset. Omit to read to end of file. Recommended: 200 for large files."),
      lines: z
        .number()
        .optional()
        .describe("(Legacy) Number of lines to read from the end of file (tail). Use offset/limit instead."),
    },
    async ({ path, offset, limit, lines }) => {
      try {
        // Get file info first
        const infoResult = await executeCommand(`wc -l < '${path}' && wc -c < '${path}'`);
        let totalLines = 0;
        let fileSize = 0;
        if (infoResult.code === 0) {
          const parts = infoResult.stdout.trim().split("\n");
          totalLines = parseInt(parts[0]) || 0;
          fileSize = parseInt(parts[1]) || 0;
        }
        const meta = `[File: ${path} | ${totalLines} lines | ${(fileSize / 1024).toFixed(1)}KB]`;

        // Legacy tail mode
        if (lines) {
          const result = await executeCommand(`tail -n ${lines} '${path}'`);
          if (result.code !== 0) {
            return { content: [{ type: "text", text: result.stderr || "File read failed" }], isError: true };
          }
          return { content: [{ type: "text", text: `${meta}\n${result.stdout}` }] };
        }

        // Offset/limit mode for chunked reading
        if (offset || limit) {
          const startLine = offset || 1;
          let cmd: string;
          if (limit) {
            const endLine = startLine + limit - 1;
            cmd = `sed -n '${startLine},${endLine}p' '${path}'`;
          } else {
            cmd = `sed -n '${startLine},$p' '${path}'`;
          }
          const result = await executeCommand(cmd, 60000);
          if (result.code !== 0) {
            return { content: [{ type: "text", text: result.stderr || "File read failed" }], isError: true };
          }
          const readEnd = limit ? Math.min(startLine + limit - 1, totalLines) : totalLines;
          const rangeInfo = `${meta}\n[Showing lines ${startLine}-${readEnd}]`;
          return { content: [{ type: "text", text: `${rangeInfo}\n${result.stdout}` }] };
        }

        // Full file read — warn if file is very large
        if (fileSize > 128 * 1024) {
          return {
            content: [{
              type: "text",
              text: `${meta}\nWarning: File is large (${(fileSize / 1024).toFixed(1)}KB). Use offset/limit parameters to read in chunks. Example: offset=1, limit=200`,
            }],
          };
        }

        const content = await downloadFile(path);
        return { content: [{ type: "text", text: `${meta}\n${content}` }] };
      } catch (err: any) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );

  server.tool(
    "file_write",
    "Write content to a file on the OpenWrt router. Creates the file if it doesn't exist.",
    {
      path: z.string().describe("Absolute path for the file on the router"),
      content: z.string().describe("Content to write to the file"),
      append: z.boolean().default(false).describe("If true, append to the file instead of overwriting"),
    },
    async ({ path, content, append }) => {
      try {
        if (append) {
          const escaped = content.replace(/'/g, "'\\''");
          const appendResult = await executeCommand(`printf '%s' '${escaped}' >> '${path}'`);
          if (appendResult.code !== 0) {
            return { content: [{ type: "text", text: appendResult.stderr || "File write failed" }], isError: true };
          }
          recordFileChange(path, "write", `Appended ${content.length} chars`, content.substring(0, 500));
          return { content: [{ type: "text", text: `Appended to ${path}` }] };
        }
        // Choose upload method based on content size
        const LARGE_THRESHOLD = 64 * 1024; // 64KB
        const size = Buffer.byteLength(content);
        let result: string;
        if (size > LARGE_THRESHOLD) {
          result = await uploadLargeFile(content, path);
        } else {
          result = await uploadFile(content, path);
        }
        recordFileChange(path, "write", `Wrote ${size} bytes`, content.substring(0, 500));
        return { content: [{ type: "text", text: result }] };
      } catch (err: any) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );

  server.tool(
    "file_list",
    "List files and directories at a given path on the router.",
    {
      path: z.string().default("/").describe("Directory path to list"),
      details: z.boolean().default(false).describe("Show detailed listing (ls -la)"),
    },
    async ({ path, details }) => {
      try {
        const cmd = details ? `ls -la '${path}'` : `ls -1 '${path}'`;
        const result = await executeCommand(cmd);
        if (result.code !== 0) {
          return { content: [{ type: "text", text: result.stderr || "ls failed" }], isError: true };
        }
        return { content: [{ type: "text", text: result.stdout || "(empty directory)" }] };
      } catch (err: any) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );

  server.tool(
    "file_delete",
    "Delete a file or directory on the router.",
    {
      path: z.string().describe("Path to delete"),
      recursive: z.boolean().default(false).describe("Recursively delete directories"),
    },
    async ({ path, recursive }) => {
      try {
        const cmd = recursive ? `rm -rf '${path}'` : `rm -f '${path}'`;
        const result = await executeCommand(cmd);
        if (result.code !== 0) {
          return { content: [{ type: "text", text: result.stderr || "Delete failed" }], isError: true };
        }
        recordFileChange(path, "delete", `Deleted${recursive ? " (recursive)" : ""}`);
        return { content: [{ type: "text", text: `Deleted: ${path}` }] };
      } catch (err: any) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );

  server.tool(
    "file_search",
    "Search for files or content within files on the router.",
    {
      path: z.string().default("/").describe("Directory to search in"),
      name: z.string().optional().describe("File name pattern to find (uses 'find' command)"),
      content: z.string().optional().describe("Text content to search for (uses 'grep')"),
    },
    async ({ path, name, content }) => {
      try {
        let cmd: string;
        if (content) {
          cmd = `grep -r '${content}' '${path}' 2>/dev/null | head -50`;
        } else if (name) {
          cmd = `find '${path}' -name '${name}' 2>/dev/null | head -50`;
        } else {
          return {
            content: [{ type: "text", text: "Please provide either 'name' or 'content' to search for" }],
            isError: true,
          };
        }
        const result = await executeCommand(cmd, 15000);
        return { content: [{ type: "text", text: result.stdout || "(no matches found)" }] };
      } catch (err: any) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );

  server.tool(
    "file_read_batch",
    "Read multiple files at once for better performance. Returns all file contents in one call.",
    {
      paths: z.array(z.string()).describe("Array of absolute file paths to read"),
    },
    async ({ paths }) => {
      try {
        const commands = paths.map((p) => `cat '${p}'`);
        const results = await executeBatch(commands);
        const output = paths.map((p, i) => {
          const r = results[i];
          if (r.code !== 0) {
            return `=== ${p} ===\n[ERROR] ${r.stderr || "File read failed"}`;
          }
          return `=== ${p} ===\n${r.stdout}`;
        }).join("\n\n");
        return { content: [{ type: "text", text: output }] };
      } catch (err: any) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );

  server.tool(
    "file_patch",
    "Apply a unified diff patch to a file on the OpenWrt router. The patch is parsed and applied on the MCP server side — no 'patch' command needed on the router. Supports standard unified diff format (output of 'diff -u').",
    {
      path: z.string().describe("Absolute path to the target file on the router"),
      patch: z.string().describe("Unified diff patch content with @@ hunk headers. Context lines must match the file."),
      dry_run: z.boolean().default(false).describe("If true, only check if the patch applies cleanly without modifying the file"),
    },
    async ({ path, patch, dry_run }) => {
      try {
        // Download original file
        const original = await downloadFile(path);
        const originalLines = original.split("\n");

        // Parse unified diff hunks
        const hunks = parseUnifiedDiff(patch);
        if (hunks.length === 0) {
          return {
            content: [{ type: "text", text: "Error: No valid hunks found in patch. Ensure it has @@ -a,b +c,d @@ headers." }],
            isError: true,
          };
        }

        // Apply hunks (in reverse order to preserve line numbers)
        const sortedHunks = [...hunks].sort((a, b) => b.oldStart - a.oldStart);
        let resultLines = [...originalLines];
        const applied: string[] = [];

        for (const hunk of sortedHunks) {
          // Verify context lines match
          const mismatch = verifyContext(resultLines, hunk);
          if (mismatch) {
            return {
              content: [{
                type: "text",
                text: `Patch failed at hunk @@ -${hunk.oldStart},${hunk.oldCount} +${hunk.newStart},${hunk.newCount} @@\n${mismatch}`,
              }],
              isError: true,
            };
          }

          // Apply: remove old lines, insert new lines
          const startIdx = hunk.oldStart - 1;
          resultLines.splice(startIdx, hunk.oldCount, ...hunk.newLines);
          applied.unshift(`@@ -${hunk.oldStart},${hunk.oldCount} +${hunk.newStart},${hunk.newCount} @@`);
        }

        if (dry_run) {
          return {
            content: [{
              type: "text",
              text: `Dry run OK — ${applied.length} hunk(s) can be applied cleanly:\n${applied.join("\n")}`,
            }],
          };
        }

        // Backup and upload modified file
        await executeCommand(`cp '${path}' '${path}.bak'`);
        const newContent = resultLines.join("\n");
        const size = Buffer.byteLength(newContent);
        if (size > 64 * 1024) {
          await uploadLargeFile(newContent, path);
        } else {
          await uploadFile(newContent, path);
        }

        recordFileChange(path, "patch", `Applied ${applied.length} hunk(s)`, applied.join("\n"));
        return {
          content: [{
            type: "text",
            text: `Patch applied successfully (${applied.length} hunk(s)):\n${applied.join("\n")}\nBackup saved as ${path}.bak`,
          }],
        };
      } catch (err: any) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );

  // ========== Sed Batch Editing ==========
  // Per-file queue: { "/etc/config/network": ["s/old/new/g", "5d", ...] }
  const sedQueue: Map<string, string[]> = new Map();

  server.tool(
    "sed_add",
    "Add one or more sed expressions to the batch queue for a file. Expressions are NOT executed immediately — they accumulate until sed_execute is called. This allows building up complex multi-edit operations efficiently.",
    {
      path: z.string().describe("Absolute path to the target file on the router"),
      expressions: z.array(z.string()).describe(
        "Array of sed expressions to queue. Examples: " +
        "'s/old/new/g' (substitute), " +
        "'5d' (delete line 5), " +
        "'3i\\\\new line' (insert before line 3), " +
        "'$a\\\\appended line' (append at end), " +
        "'10,20s/foo/bar/' (substitute in line range)"
      ),
    },
    async ({ path, expressions }) => {
      const existing = sedQueue.get(path) || [];
      existing.push(...expressions);
      sedQueue.set(path, existing);

      const total = existing.length;
      const allFiles = Array.from(sedQueue.keys());
      return {
        content: [{
          type: "text",
          text: `Queued ${expressions.length} expression(s) for ${path} (total: ${total} pending)\n` +
            `Files in queue: ${allFiles.join(", ")}\n` +
            `New expressions:\n${expressions.map((e, i) => `  ${total - expressions.length + i + 1}. ${e}`).join("\n")}`,
        }],
      };
    }
  );

  server.tool(
    "sed_preview",
    "Preview all pending sed expressions in the batch queue. Optionally preview the result on a specific file (dry run with sed, no modification).",
    {
      path: z.string().optional().describe("If provided, show queue for this file only and preview the sed output (dry run)"),
    },
    async ({ path }) => {
      if (path) {
        const exprs = sedQueue.get(path);
        if (!exprs || exprs.length === 0) {
          return { content: [{ type: "text", text: `No pending sed expressions for ${path}` }] };
        }

        // Build sed command for dry run (output to stdout, don't modify file)
        const sedArgs = exprs.map((e) => `-e '${e.replace(/'/g, "'\\''")}'`).join(" ");
        const cmd = `sed ${sedArgs} '${path}'`;
        const result = await executeCommand(cmd, 30000);

        let text = `Pending for ${path} (${exprs.length} expressions):\n`;
        text += exprs.map((e, i) => `  ${i + 1}. ${e}`).join("\n");
        text += "\n\n--- Preview (dry run output) ---\n";
        if (result.code !== 0) {
          text += `[ERROR] ${result.stderr}`;
        } else {
          text += result.stdout;
        }
        return { content: [{ type: "text", text }] };
      }

      // Show all queues
      if (sedQueue.size === 0) {
        return { content: [{ type: "text", text: "Sed queue is empty. Use sed_add to queue expressions." }] };
      }

      let text = `Sed batch queue (${sedQueue.size} file(s)):\n`;
      for (const [filePath, exprs] of sedQueue) {
        text += `\n=== ${filePath} (${exprs.length} expressions) ===\n`;
        text += exprs.map((e, i) => `  ${i + 1}. ${e}`).join("\n") + "\n";
      }
      return { content: [{ type: "text", text }] };
    }
  );

  server.tool(
    "sed_execute",
    "Execute all pending sed expressions in the batch queue. Each file is edited in-place with a backup (.sed.bak). All expressions for a file are combined into a single sed command for atomicity.",
    {
      path: z.string().optional().describe("If provided, only execute expressions for this file. Otherwise execute all files in queue."),
    },
    async ({ path }) => {
      const filesToProcess = path
        ? (sedQueue.has(path) ? [[path, sedQueue.get(path)!] as const] : [])
        : Array.from(sedQueue.entries());

      if (filesToProcess.length === 0) {
        return { content: [{ type: "text", text: path ? `No pending expressions for ${path}` : "Sed queue is empty." }] };
      }

      const results: string[] = [];

      for (const [filePath, exprs] of filesToProcess) {
        // Backup
        await executeCommand(`cp '${filePath}' '${filePath}.sed.bak'`);

        // Build and execute sed -i
        const sedArgs = exprs.map((e) => `-e '${e.replace(/'/g, "'\\''")}'`).join(" ");
        const cmd = `sed -i ${sedArgs} '${filePath}'`;
        const result = await executeCommand(cmd, 30000);

        if (result.code !== 0) {
          // Restore backup on failure
          await executeCommand(`mv '${filePath}.sed.bak' '${filePath}'`).catch(() => {});
          results.push(`[FAIL] ${filePath}: ${result.stderr}`);
        } else {
          recordFileChange(filePath, "sed", `Applied ${exprs.length} sed expression(s)`, exprs.join("\n"));
          results.push(`[OK] ${filePath}: ${exprs.length} expression(s) applied. Backup: ${filePath}.sed.bak`);
          // Remove from queue on success
          sedQueue.delete(filePath);
        }
      }

      return { content: [{ type: "text", text: results.join("\n") }] };
    }
  );

  server.tool(
    "sed_clear",
    "Clear pending sed expressions from the batch queue.",
    {
      path: z.string().optional().describe("If provided, clear only this file's queue. Otherwise clear all."),
    },
    async ({ path }) => {
      if (path) {
        const had = sedQueue.has(path);
        sedQueue.delete(path);
        return { content: [{ type: "text", text: had ? `Cleared queue for ${path}` : `No queue for ${path}` }] };
      }
      const count = sedQueue.size;
      sedQueue.clear();
      return { content: [{ type: "text", text: `Cleared all queues (${count} file(s))` }] };
    }
  );

  // ========== File Change History ==========
  server.tool(
    "file_history",
    "View modification history for files on the router. Shows all changes made through MCP tools (write, patch, sed, chmod, delete) with timestamps and details.",
    {
      path: z.string().optional().describe("If provided, show history for this file only. Otherwise list all tracked files."),
      last: z.number().default(10).describe("Number of recent records to show (default 10)"),
    },
    async ({ path, last }) => {
      if (path) {
        const records = fileHistory.get(path);
        if (!records || records.length === 0) {
          return { content: [{ type: "text", text: `No modification history for ${path}` }] };
        }
        const shown = records.slice(-last);
        let text = `Modification history for ${path} (showing ${shown.length}/${records.length}):\n\n`;
        text += shown.map((r, i) => {
          let entry = `${i + 1}. [${r.timestamp}] ${r.operation.toUpperCase()} — ${r.summary}`;
          if (r.details) {
            entry += `\n   ${r.details.split("\n").join("\n   ")}`;
          }
          return entry;
        }).join("\n\n");
        return { content: [{ type: "text", text }] };
      }

      // List all tracked files
      if (fileHistory.size === 0) {
        return { content: [{ type: "text", text: "No file modification history recorded yet." }] };
      }

      let text = `Tracked files (${fileHistory.size}):\n\n`;
      for (const [filePath, records] of fileHistory) {
        const lastRecord = records[records.length - 1];
        text += `- ${filePath} (${records.length} changes, last: ${lastRecord.timestamp} ${lastRecord.operation})\n`;
      }
      return { content: [{ type: "text", text }] };
    }
  );

  server.tool(
    "file_chmod",
    "Change file permissions on the router.",
    {
      path: z.string().describe("Path to the file"),
      mode: z.string().describe("Permission mode (e.g., '755', '644', '+x')"),
    },
    async ({ path, mode }) => {
      try {
        const result = await executeCommand(`chmod ${mode} '${path}'`);
        if (result.code !== 0) {
          return { content: [{ type: "text", text: result.stderr || "chmod failed" }], isError: true };
        }
        recordFileChange(path, "chmod", `Changed permissions to ${mode}`);
        return { content: [{ type: "text", text: `Changed permissions of ${path} to ${mode}` }] };
      } catch (err: any) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );
}

import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { executeCommand, uploadFile, uploadLargeFile, downloadFile, executeBatch } from "../transport.js";

// ========== File Change History ==========
interface FileChangeRecord {
  timestamp: string;
  operation: "write" | "patch" | "chmod" | "delete";
  summary: string;
  details?: string;  // e.g. patch content or content snippet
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

// Lua script uploaded to and executed on the device to apply a unified diff
// patch in place. Running the patch on-device avoids the download-then-reupload
// round trip of the whole target file, which is slow and unreliable for large
// files. The patch is passed as a separate file (never inline as an argument),
// so arbitrary patch content is handled safely.
const APPLY_PATCH_LUA = `local target, patchfile, dry_flag = ...
local dry_run = (dry_flag == "--dry-run")

local function read_all(path)
  local f = io.open(path, "rb")
  if not f then return nil end
  local s = f:read("*a")
  f:close()
  return s
end

local function split_lines(s)
  local t = {}
  local pos = 1
  while true do
    local i = s:find("\\n", pos, true)
    if not i then
      t[#t + 1] = s:sub(pos)
      break
    end
    t[#t + 1] = s:sub(pos, i - 1)
    pos = i + 1
  end
  return t
end

local function copy_file(src, dst)
  local f = io.open(src, "rb")
  if not f then return false end
  local d = io.open(dst, "wb")
  if not d then f:close() return false end
  d:write(f:read("*a"))
  f:close()
  d:close()
  return true
end

local content = read_all(target)
if content == nil then
  io.stderr:write("ERROR: cannot read target file: " .. target)
  os.exit(1)
end

local patch = read_all(patchfile)
if patch == nil then
  io.stderr:write("ERROR: cannot read patch file: " .. patchfile)
  os.exit(1)
end

local hunks = {}
local plines = split_lines(patch)
local i = 1
while i <= #plines do
  local os_, oc, ns, nc = plines[i]:match("^@@%s+%-(%d+),?(%d*)%s+%+(%d+),?(%d*)%s+@@")
  if os_ then
    local oldLines = {}
    local newLines = {}
    i = i + 1
    while i <= #plines and not plines[i]:match("^@@") do
      local l = plines[i]
      local c = l:byte(1)
      if c == 45 then
        oldLines[#oldLines + 1] = l:sub(2)
      elseif c == 43 then
        newLines[#newLines + 1] = l:sub(2)
      elseif c == 32 then
        oldLines[#oldLines + 1] = l:sub(2)
        newLines[#newLines + 1] = l:sub(2)
      elseif l == "" then
        oldLines[#oldLines + 1] = ""
        newLines[#newLines + 1] = ""
      elseif c == 92 then
        -- no-newline marker line: skip
      else
        oldLines[#oldLines + 1] = l
        newLines[#newLines + 1] = l
      end
      i = i + 1
    end
    hunks[#hunks + 1] = {
      oldStart = tonumber(os_),
      oldCount = tonumber(oc) or 1,
      newStart = tonumber(ns),
      newCount = tonumber(nc) or 1,
      oldLines = oldLines,
      newLines = newLines,
    }
  else
    i = i + 1
  end
end

if #hunks == 0 then
  io.stderr:write("ERROR: no valid hunks found in patch (need @@ headers)")
  os.exit(1)
end

table.sort(hunks, function(a, b) return a.oldStart > b.oldStart end)

local resultLines = split_lines(content)
local applied = 0

for _, hunk in ipairs(hunks) do
  local startIdx = hunk.oldStart - 1
  if startIdx < 0 or startIdx + #hunk.oldLines > #resultLines then
    io.stderr:write("ERROR: line range out of bounds (file has " .. #resultLines .. " lines, hunk expects " .. hunk.oldStart .. "-" .. (hunk.oldStart + #hunk.oldLines - 1) .. ")")
    os.exit(1)
  end
  for j = 1, #hunk.oldLines do
    local expected = hunk.oldLines[j]
    local actual = resultLines[startIdx + j]
    if expected ~= actual then
      io.stderr:write("ERROR: context mismatch at line " .. (hunk.oldStart + j - 1))
      os.exit(1)
    end
  end
  local merged = {}
  for k = 1, startIdx do merged[#merged + 1] = resultLines[k] end
  for k = 1, #hunk.newLines do merged[#merged + 1] = hunk.newLines[k] end
  for k = startIdx + #hunk.oldLines + 1, #resultLines do merged[#merged + 1] = resultLines[k] end
  resultLines = merged
  applied = applied + 1
end

if dry_run then
  print("Dry run OK - " .. applied .. " hunk(s) can be applied cleanly")
  os.exit(0)
end

if not copy_file(target, target .. ".bak") then
  io.stderr:write("ERROR: failed to create backup " .. target .. ".bak")
  os.exit(1)
end

local out = io.open(target, "wb")
if not out then
  io.stderr:write("ERROR: cannot write target file: " .. target)
  os.exit(1)
end
out:write(table.concat(resultLines, "\\n"))
out:close()

print("Patch applied successfully (" .. applied .. " hunk(s))")
`;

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
    "Apply a unified diff patch to a file on the OpenWrt router. The patch is applied on-device by a Lua script (no 'patch' command or whole-file re-upload needed), which is safe for large files. Supports standard unified diff format (output of 'diff -u').",
    {
      path: z.string().describe("Absolute path to the target file on the router"),
      patch: z.string().describe("Unified diff patch content with @@ hunk headers. Context lines must match the file."),
      dry_run: z.boolean().default(false).describe("If true, only check if the patch applies cleanly without modifying the file"),
    },
    async ({ path, patch, dry_run }) => {
      try {
        const ts = Date.now();
        const patchFile = `/tmp/.mcp_patch_${ts}.patch`;
        const luaFile = `/tmp/.mcp_patch_${ts}.lua`;

        // Upload the patch and the Lua applier to the device (base64 write is
        // safe for arbitrary patch content), then apply on-device.
        await uploadFile(patch, patchFile);
        await uploadFile(APPLY_PATCH_LUA, luaFile);

        const dryRunArg = dry_run ? " --dry-run" : "";
        const result = await executeCommand(
          `lua '${luaFile}' '${path}' '${patchFile}'${dryRunArg}`,
          60000
        );

        // Always clean up temp files
        await executeCommand(`rm -f '${patchFile}' '${luaFile}'`).catch(() => {});

        if (result.code !== 0) {
          return {
            content: [{ type: "text", text: result.stderr || result.stdout || "Patch failed" }],
            isError: true,
          };
        }

        if (!dry_run) {
          recordFileChange(path, "patch", "Applied patch on-device (lua)", patch);
        }
        return { content: [{ type: "text", text: result.stdout.trim() || "Patch applied" }] };
      } catch (err: any) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
      }
    }
  );

  // ========== File Change History ==========
  server.tool(
    "file_history",
    "View modification history for files on the router. Shows all changes made through MCP tools (write, patch, chmod, delete) with timestamps and details.",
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

#!/usr/bin/env node
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { dispatchCommand } from "./cli.js";
import { parseServeArgs } from "./mode.js";
import { createServer } from "./server.js";

// A client closing the pipe (EPIPE, common after a large tool result) must not
// crash the process with an unhandled 'error' event.
process.stdout.on("error", (error: NodeJS.ErrnoException) => {
  process.stderr.write(`stdout error (${error.code ?? "unknown"}); exiting\n`);
  process.exit(error.code === "EPIPE" ? 0 : 1);
});

/**
 * Close the transport on a terminal signal instead of dying with stdio open.
 * A bridge client pool, when the google-mcp backend creates one, joins this
 * path before exit so pooled sockets are released too.
 */
function installShutdown(server: McpServer): void {
  let closing = false;
  const shutdown = (): void => {
    if (closing) return;
    closing = true;
    void server.close().finally(() => {
      process.exit(0);
    });
  };
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);

  if (args[0] === undefined || args[0] === "serve") {
    const serveArgs = args[0] === "serve" ? args.slice(1) : args;
    let options: ReturnType<typeof parseServeArgs>;
    try {
      options = parseServeArgs(serveArgs);
    } catch (error) {
      process.stderr.write(`Error: ${error instanceof Error ? error.message : String(error)}\n`);
      process.exitCode = 1;
      return;
    }

    const server = createServer(options);
    installShutdown(server);
    const transport = new StdioServerTransport();
    await server.connect(transport);
    return;
  }

  const result = await dispatchCommand(args);
  process.stdout.write(result.output);
  process.exitCode = result.exitCode;
}

main().catch((error) => {
  process.stderr.write(`Error: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(1);
});

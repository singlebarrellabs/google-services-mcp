#!/usr/bin/env node
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { authManager } from "./auth/manager.js";
import { BridgeClientPool } from "./bridge/client.js";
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
 * Close the transport on a terminal signal instead of dying with stdio open,
 * and release any pooled bridge connections first so the process does not exit
 * with open sockets.
 */
function installShutdown(server: McpServer, pool?: BridgeClientPool): void {
  let closing = false;
  const shutdown = (): void => {
    if (closing) return;
    closing = true;
    void (pool?.closeAll() ?? Promise.resolve())
      .catch(() => undefined)
      .finally(() => server.close())
      .finally(() => {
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

    const bridgePool =
      options.mode === "google-mcp"
        ? new BridgeClientPool({
            getAccessToken: (name, tokenOptions) => authManager.getAccessToken(name, tokenOptions),
          })
        : undefined;
    const server = createServer({ ...options, bridgePool });
    installShutdown(server, bridgePool);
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

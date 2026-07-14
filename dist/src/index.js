#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer } from "./server.js";
import { runCli } from "./cli.js";
const command = process.argv[2];
if (command && command !== "serve") {
    process.exitCode = await runCli(process.argv.slice(2));
}
else {
    const server = createServer();
    await server.connect(new StdioServerTransport());
}
//# sourceMappingURL=index.js.map
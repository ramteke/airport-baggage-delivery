import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { loadOperationalDataProvider } from "./integrations/operational-provider.js";
import { createAvailabilityMcpServer } from "./mcp/server.js";

// MCP stdio reserves stdout for JSON-RPC, so startup diagnostics go to stderr.
const operationalProvider = await loadOperationalDataProvider();
console.error(`GateCarry availability MCP server starting over stdio (mode=${operationalProvider.mode}).`);
void serveStdio(() => createAvailabilityMcpServer(operationalProvider));

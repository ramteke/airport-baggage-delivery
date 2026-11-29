import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { createAvailabilityMcpServer } from "./mcp/server.js";

// MCP stdio reserves stdout for JSON-RPC, so startup diagnostics go to stderr.
console.error("GateCarry availability MCP server starting over stdio.");
void serveStdio(createAvailabilityMcpServer);

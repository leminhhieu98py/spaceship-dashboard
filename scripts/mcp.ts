import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { createDemoBackend } from "../src/server/backend";
import { createAnalyticsServer } from "../src/server/mcp-host";

const backend = createDemoBackend();
serveStdio(() => createAnalyticsServer(() => backend));

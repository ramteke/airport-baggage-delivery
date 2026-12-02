import { callGateCarryToolThroughMcp } from "../agent/request-agent.js";

interface OperationsOverview {
  mode: string;
  generatedAt: string;
  routeCapacity: Array<{
    hotel: string;
    airport: string;
    terminal: string;
    remainingBagCapacity: number;
  }>;
  bookingCounts: Record<string, number>;
  queuedNotifications: number;
}

const overview = await callGateCarryToolThroughMcp<OperationsOverview>(
  "get_operations_overview",
  {},
);

console.log(`GateCarry Operations — ${overview.mode} — ${overview.generatedAt}`);
console.log("\nCourier routes");
console.table(overview.routeCapacity);
console.log("Booking status counts");
for (const [status, count] of Object.entries(overview.bookingCounts)) {
  console.log(`  ${status.padEnd(18)} ${count}`);
}
console.log(`\nQueued notifications: ${overview.queuedNotifications}`);

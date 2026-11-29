import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { checkAvailabilityThroughMcp, collectBaggageRequest } from "./request-agent.js";

const terminal = createInterface({ input: stdin, output: stdout });
const inputLines = terminal[Symbol.asyncIterator]();

async function ask(prompt: string): Promise<string> {
  stdout.write(prompt);
  const next = await inputLines.next();
  return next.done ? "cancel" : next.value;
}

try {
  console.log("GateCarry Request Agent");
  console.log("Describe your hotel-to-airport luggage delivery request. Type 'cancel' to stop.\n");
  const firstMessage = await ask("You: ");
  const request = await collectBaggageRequest(firstMessage, (question) =>
    ask(`\nAgent: ${question}\nYou: `),
  );

  if (!request) {
    console.log("Request cancelled.");
  } else {
    console.log("\nChecking same-day availability through MCP...");
    const result = await checkAvailabilityThroughMcp(request);
    console.log(`\n${result.available ? "AVAILABLE" : "UNAVAILABLE"} — ${result.reasonCode}`);
    console.log(result.explanation);
    if (result.available) {
      console.log(`Pickup: ${result.pickupWindow.start} to ${result.pickupWindow.end}`);
      console.log(`Estimated airport arrival: ${result.estimatedArrival}`);
      console.log(`Flight buffer: ${result.flightBufferMinutes} minutes`);
    }
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  terminal.close();
}

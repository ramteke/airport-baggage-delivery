import { createInterface } from "node:readline/promises";
import { randomUUID } from "node:crypto";
import { stdin, stdout } from "node:process";
import type { DeliveryQuote } from "../bookings/booking-service.js";
import type { AvailabilityResult, BookingRecord } from "../domain/models.js";
import type { PolicySearchResult } from "../rag/policy-retriever.js";
import { callGateCarryToolThroughMcp, collectBaggageRequest } from "./request-agent.js";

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
    const result = await callGateCarryToolThroughMcp<AvailabilityResult>(
      "check_same_day_availability",
      { ...request },
    );
    console.log(`\n${result.available ? "AVAILABLE" : "UNAVAILABLE"} — ${result.reasonCode}`);
    console.log(result.explanation);

    const policy = await callGateCarryToolThroughMcp<PolicySearchResult>(
      "search_baggage_policies",
      { query: policyQueryFor(result) },
    );
    if (policy.found) {
      console.log("\nPolicy evidence:");
      for (const citation of policy.citations) {
        console.log(`- ${citation.section} — ${citation.source}`);
        console.log(`  ${citation.excerpt.replace(/\s+/g, " ")}`);
      }
    } else {
      console.log(`\nPolicy search: ${policy.answer}`);
    }

    if (result.available) {
      console.log(`Pickup: ${result.pickupWindow.start} to ${result.pickupWindow.end}`);
      console.log(`Estimated airport arrival: ${result.estimatedArrival}`);
      console.log(`Flight buffer: ${result.flightBufferMinutes} minutes`);

      const quote = await callGateCarryToolThroughMcp<DeliveryQuote>(
        "quote_baggage_delivery",
        { ...request },
      );
      if (!quote.available) {
        console.log(`\nA quote is no longer available: ${quote.result.explanation}`);
      } else {
        console.log(`\nQuote: ${quote.totalPrice} ${quote.currency} (${quote.pricePerBag} ${quote.currency} per bag)`);
        console.log(`Quote reference: ${quote.quoteId}`);
        const confirmation = await ask("Create this booking? This will reserve mock route capacity. (yes/no): ");
        if (/^(yes|y)$/i.test(confirmation.trim())) {
          const booking = await callGateCarryToolThroughMcp<BookingRecord>(
            "create_baggage_booking",
            {
              request: { ...quote.request },
              quoteId: quote.quoteId,
              idempotencyKey: randomUUID(),
              confirmed: true,
            },
          );
          console.log(`\nBooking created: ${booking.bookingId} — ${booking.status}`);

          const tracking = await callGateCarryToolThroughMcp<{ found: boolean; status?: string; statusHistory?: Array<{ status: string; changedAt: string }> }>(
            "get_baggage_status",
            { bookingId: booking.bookingId },
          );
          if (tracking.found) {
            console.log(`Tracking: ${tracking.status}`);
            for (const event of tracking.statusHistory ?? []) {
              console.log(`- ${event.status} at ${event.changedAt}`);
            }
          }
          console.log("A mock customer notification has been queued in the local outbox.");
        } else {
          console.log("No booking created; the quote was informational only.");
        }
      }
    }
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  terminal.close();
}

function policyQueryFor(result: AvailabilityResult): string {
  if (!result.available) {
    switch (result.reasonCode) {
      case "CUTOFF_PASSED": return "same-day delivery cut-off time hotel local timezone";
      case "BAGGAGE_LIMIT_EXCEEDED": return "baggage allowance maximum number bags total weight restrictions";
      case "CAPACITY_UNAVAILABLE": return "courier route capacity availability";
      case "FLIGHT_TOO_SOON": return "minimum flight departure safety buffer airport arrival";
      case "SAME_DAY_ARRIVAL_NOT_POSSIBLE": return "same-day delivery date estimate";
      default: return "hotel airport courier route eligibility policy";
    }
  }
  return "same-day delivery cut-off pickup window flight safety buffer baggage limits";
}

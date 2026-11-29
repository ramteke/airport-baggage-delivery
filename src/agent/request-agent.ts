import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import path from "node:path";
import { mockAvailabilityData } from "../data/mock-data.js";
import type { BaggageRequest, AvailabilityResult } from "../domain/models.js";
import { epochToZonedDateTime, localDateTimeToEpoch } from "../time/zoned-date-time.js";
import { extractTravelerDetails, missingDetailQuestions, type ParsedTravelerDetails } from "./parse-request.js";

export async function collectBaggageRequest(
  firstMessage: string,
  ask: (question: string) => Promise<string>,
  now = Date.now(),
): Promise<BaggageRequest | undefined> {
  let details = extractTravelerDetails(firstMessage, {}, now);

  while (true) {
    const missing = missingDetailQuestions(details);
    if (missing.length === 0) return toBaggageRequest(details, now);

    const next = missing[0]!;
    const answer = await ask(next.question);
    if (/^(cancel|quit|exit)$/i.test(answer.trim())) return undefined;
    details = extractTravelerDetails(answer, details, now);

    if (hasUnparsedAnswer(next.key, answer, details)) {
      const original = next.question;
      console.log("I couldn't extract that detail. Please try again with a clear value.");
      const retry = await ask(original);
      if (/^(cancel|quit|exit)$/i.test(retry.trim())) return undefined;
      details = extractTravelerDetails(retry, details, now);
    }
  }
}

export async function checkAvailabilityThroughMcp(
  request: BaggageRequest,
): Promise<AvailabilityResult> {
  const serverEntry = path.resolve("dist/index.js");
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [serverEntry],
  });
  const client = new Client({ name: "gatecarry-request-agent", version: "0.3.0" });

  try {
    await client.connect(transport);
    const response = await client.callTool({
      name: "check_same_day_availability",
      arguments: { ...request },
    });

    if (response.isError) {
      throw new Error(readTextContent(response.content) || "Availability tool failed.");
    }

    const text = readTextContent(response.content);
    if (!text) throw new Error("Availability tool returned no text result.");
    return JSON.parse(text) as AvailabilityResult;
  } finally {
    await client.close();
  }
}

function toBaggageRequest(details: ParsedTravelerDetails, now: number): BaggageRequest {
  const hotel = mockAvailabilityData.hotels.find((item) => item.id === details.hotelId);
  const airport = mockAvailabilityData.airports.find((item) => item.code === details.airportCode);
  if (!hotel || !airport || !details.pickupDate || !details.flightTime || !details.bagCount || !details.totalWeightKg || !details.terminal) {
    throw new Error("Cannot create a baggage request while required details are missing.");
  }

  const departureInstant = localDateTimeToEpoch(
    details.pickupDate,
    details.flightTime,
    airport.timeZone,
  );

  return {
    hotelId: hotel.id,
    airportCode: airport.code,
    terminal: details.terminal,
    pickupDate: details.pickupDate,
    requestedAt: epochToZonedDateTime(now, hotel.timeZone),
    flightDepartureAt: epochToZonedDateTime(departureInstant, airport.timeZone),
    bagCount: details.bagCount,
    totalWeightKg: details.totalWeightKg,
  };
}

function hasUnparsedAnswer(
  key: keyof ParsedTravelerDetails,
  answer: string,
  details: ParsedTravelerDetails,
): boolean {
  if (!answer.trim()) return true;
  return details[key] === undefined;
}

function readTextContent(content: Array<{ type: string; text?: string }>): string {
  return content
    .filter((item) => item.type === "text" && item.text)
    .map((item) => item.text)
    .join("\n");
}

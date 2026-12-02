import { Client } from "@modelcontextprotocol/client";
import { getDefaultEnvironment, StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { join } from "node:path";
import { getCurrentInstant } from "../config/clock.js";
import { projectRoot } from "../config/paths.js";
import { mockAvailabilityData } from "../data/mock-data.js";
import type { BaggageRequest, AvailabilityResult } from "../domain/models.js";
import { epochToZonedDateTime, localDateTimeToEpoch } from "../time/zoned-date-time.js";
import { extractTravelerDetails, missingDetailQuestions, type ParsedTravelerDetails } from "./parse-request.js";

export async function collectBaggageRequest(
  firstMessage: string,
  ask: (question: string) => Promise<string>,
  now = getCurrentInstant(),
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

export async function callGateCarryToolThroughMcp<T>(
  toolName: string,
  argumentsValue: Record<string, unknown>,
): Promise<T> {
  const serverEntry = join(projectRoot, "dist", "index.js");
  const serverEnvironment = getDefaultEnvironment();
  for (const name of [
    "GATECARRY_MODE",
    "GATECARRY_OPERATIONS_URL",
    "GATECARRY_OPERATIONS_TOKEN",
    "GATECARRY_DATA_DIRECTORY",
    "GATECARRY_MOCK_NOW",
  ]) {
    const value = process.env[name];
    if (value !== undefined) serverEnvironment[name] = value;
  }
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [serverEntry],
    cwd: projectRoot,
    env: serverEnvironment,
  });
  const client = new Client({ name: "gatecarry-request-agent", version: "0.3.0" });

  try {
    await client.connect(transport);
    const response = await client.callTool({
      name: toolName,
      arguments: { ...argumentsValue },
    });

    if (response.isError) {
      throw new Error(readTextContent(response.content) || `MCP tool '${toolName}' failed.`);
    }

    const text = readTextContent(response.content);
    if (!text) throw new Error(`MCP tool '${toolName}' returned no text result.`);
    return JSON.parse(text) as T;
  } finally {
    await client.close();
  }
}

export function checkAvailabilityThroughMcp(
  request: BaggageRequest,
): Promise<AvailabilityResult> {
  return callGateCarryToolThroughMcp<AvailabilityResult>(
    "check_same_day_availability",
    { ...request },
  );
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

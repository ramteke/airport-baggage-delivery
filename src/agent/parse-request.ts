import { mockAvailabilityData } from "../data/mock-data.js";
import type { LocalDate, LocalTime } from "../domain/models.js";
import { isValidLocalDate, localDateAt } from "../time/zoned-date-time.js";

export interface ParsedTravelerDetails {
  hotelId?: string;
  airportCode?: string;
  terminal?: string;
  pickupDate?: LocalDate;
  flightTime?: LocalTime;
  bagCount?: number;
  totalWeightKg?: number;
}

const numberWords: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
};

/** A small deterministic parser for the supported MVP vocabulary. */
export function extractTravelerDetails(
  message: string,
  previous: ParsedTravelerDetails = {},
  now = Date.now(),
): ParsedTravelerDetails {
  const details: ParsedTravelerDetails = { ...previous };
  const normalized = normalize(message);

  const hotel = mockAvailabilityData.hotels.find((candidate) => {
    const name = normalize(candidate.name);
    const shortName = normalize(candidate.name.replace(/\s+hotel$/i, ""));
    const id = normalize(candidate.id.replace(/-/g, " "));
    return normalized.includes(name) || normalized.includes(shortName) || normalized.includes(id);
  });
  if (hotel) details.hotelId = hotel.id;

  const airport = mockAvailabilityData.airports.find((candidate) => {
    const name = normalize(candidate.name);
    const shortName = normalize(candidate.name.replace(/\s+(international\s+)?airport$/i, ""));
    return (
      new RegExp(`\\b${candidate.code.toLowerCase()}\\b`).test(normalized) ||
      normalized.includes(name) ||
      normalized.includes(shortName)
    );
  });
  if (airport) details.airportCode = airport.code;

  const terminalMatch = /\b(?:terminal\s*|t)([1-9])\b/i.exec(message);
  if (terminalMatch?.[1]) details.terminal = terminalMatch[1];

  const hotelTimeZone = mockAvailabilityData.hotels.find(
    (candidate) => candidate.id === details.hotelId,
  )?.timeZone;
  const dateTimeZone = hotelTimeZone ?? "Asia/Tokyo";
  const today = localDateAt(now, dateTimeZone);
  if (/\btomorrow\b/i.test(message)) {
    details.pickupDate = addDays(today, 1);
  } else if (/\btoday\b/i.test(message)) {
    details.pickupDate = today;
  } else {
    const dateMatch = /\b(\d{4}-\d{2}-\d{2})\b/.exec(message);
    if (dateMatch?.[1] && isValidLocalDate(dateMatch[1])) {
      details.pickupDate = dateMatch[1];
    }
  }

  const flightTime = parseFlightTime(message);
  if (flightTime) details.flightTime = flightTime;

  const bagMatch = new RegExp(
    `\\b(${numberOrWordPattern()})\\s+(?:(\\d+(?:\\.\\d+)?)\\s*kg\\s+)?(?:bags?|suitcases?)\\b`,
    "i",
  ).exec(message);
  if (bagMatch?.[1]) {
    const count = parseCount(bagMatch[1]);
    if (count) details.bagCount = count;
    if (bagMatch[2] && count) {
      details.totalWeightKg = Number(bagMatch[2]) * count;
    }
  }

  const eachWeightMatch = /\b(\d+(?:\.\d+)?)\s*kg\s*(?:each|per\s+bag)\b/i.exec(message);
  if (eachWeightMatch?.[1] && details.bagCount && !bagMatch?.[2]) {
    details.totalWeightKg = Number(eachWeightMatch[1]) * details.bagCount;
  }

  const totalWeightMatch =
    /\btotal(?:\s+weight)?(?:\s+of)?\s+(\d+(?:\.\d+)?)\s*kg\b/i.exec(message) ??
    /\b(\d+(?:\.\d+)?)\s*kg\s+(?:in\s+)?total\b/i.exec(message);
  if (totalWeightMatch?.[1]) {
    details.totalWeightKg = Number(totalWeightMatch[1]);
  } else if (!bagMatch?.[2] && !eachWeightMatch?.[1]) {
    const weightMatch = /\b(\d+(?:\.\d+)?)\s*kg\b/i.exec(message);
    if (weightMatch?.[1]) details.totalWeightKg = Number(weightMatch[1]);
  }

  return details;
}

export function missingDetailQuestions(
  details: ParsedTravelerDetails,
): Array<{ key: keyof ParsedTravelerDetails; question: string }> {
  const questions: Array<{ key: keyof ParsedTravelerDetails; question: string }> = [];
  if (!details.hotelId) {
    questions.push({ key: "hotelId", question: "Which supported hotel are you staying at? (Example: Sakura Hotel)" });
  }
  if (!details.airportCode) {
    questions.push({ key: "airportCode", question: "Which airport are you sending the bags to? (Haneda/HND or Narita/NRT)" });
  }
  if (!details.terminal) {
    questions.push({ key: "terminal", question: "Which airport terminal should receive the bags? (Example: Terminal 3)" });
  }
  if (!details.pickupDate) {
    questions.push({ key: "pickupDate", question: "What is the pickup date? Say today, tomorrow, or use YYYY-MM-DD." });
  }
  if (!details.flightTime) {
    questions.push({ key: "flightTime", question: "What time does your flight depart? (Example: 8:00 PM or 20:00)" });
  }
  if (!details.bagCount) {
    questions.push({ key: "bagCount", question: "How many bags should be delivered?" });
  }
  if (!details.totalWeightKg) {
    questions.push({ key: "totalWeightKg", question: "What is the combined weight of the bags in kg?" });
  }
  return questions;
}

function parseFlightTime(message: string): LocalTime | undefined {
  const meridiemMatch = /\b(\d{1,2})(?::([0-5]\d))?\s*(a\.?m\.?|p\.?m\.?)\b/i.exec(message);
  if (meridiemMatch?.[1]) {
    let hour = Number(meridiemMatch[1]);
    const minute = Number(meridiemMatch[2] ?? "0");
    const isPm = /^p/i.test(meridiemMatch[3] ?? "");
    if (hour < 1 || hour > 12) return undefined;
    if (hour === 12) hour = 0;
    if (isPm) hour += 12;
    return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}` as LocalTime;
  }

  const twentyFourHourMatch = /\b([01]?\d|2[0-3]):([0-5]\d)\b/.exec(message);
  if (!twentyFourHourMatch?.[1] || !twentyFourHourMatch[2]) return undefined;
  return `${String(Number(twentyFourHourMatch[1])).padStart(2, "0")}:${twentyFourHourMatch[2]}` as LocalTime;
}

function parseCount(value: string): number | undefined {
  return numberWords[value.toLowerCase()] ?? (Number.isInteger(Number(value)) ? Number(value) : undefined);
}

function numberOrWordPattern(): string {
  return `\\d+|${Object.keys(numberWords).join("|")}`;
}

function normalize(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function addDays(date: LocalDate, days: number): LocalDate {
  const value = new Date(`${date}T00:00:00.000Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10) as LocalDate;
}

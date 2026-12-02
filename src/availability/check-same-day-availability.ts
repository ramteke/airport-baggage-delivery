import { mockAvailabilityData } from "../data/mock-data.js";
import type {
  AvailabilityData,
  AvailabilityResult,
  BaggageRequest,
  UnavailableReasonCode,
} from "../domain/models.js";
import {
  epochToZonedDateTime,
  isValidLocalDate,
  isValidLocalTime,
  isValidZonedDateTime,
  localDateAt,
  localDateTimeToEpoch,
  localTimeAt,
} from "../time/zoned-date-time.js";

/**
 * Evaluate a same-day delivery request using only the supplied snapshot of
 * operational data. Supplying requestedAt makes the decision reproducible.
 */
export function checkSameDayAvailability(
  request: BaggageRequest,
  data: AvailabilityData = mockAvailabilityData,
): AvailabilityResult {
  const invalid = validateRequest(request);
  if (invalid) return unavailable("INVALID_REQUEST", invalid);

  const hotel = data.hotels.find((candidate) => candidate.id === request.hotelId);
  if (!hotel) {
    return unavailable(
      "HOTEL_NOT_SUPPORTED",
      `Hotel '${request.hotelId}' is not in the supported hotel list.`,
    );
  }

  const airport = data.airports.find(
    (candidate) => candidate.code === request.airportCode,
  );
  if (!airport) {
    return unavailable(
      "AIRPORT_NOT_SUPPORTED",
      `Airport '${request.airportCode}' is not supported.`,
    );
  }

  if (!airport.terminals.includes(request.terminal)) {
    return unavailable(
      "TERMINAL_NOT_SUPPORTED",
      `Terminal ${request.terminal} is not listed for ${airport.name}.`,
    );
  }

  const route = data.routes.find(
    (candidate) =>
      candidate.hotelId === hotel.id &&
      candidate.airportCode === airport.code &&
      candidate.terminal === request.terminal,
  );
  if (!route) {
    return unavailable(
      "ROUTE_NOT_SUPPORTED",
      `No same-day courier route is configured from ${hotel.name} to ${airport.name}, Terminal ${request.terminal}.`,
    );
  }

  const requestedAt = Date.parse(request.requestedAt);
  const flightDepartureAt = Date.parse(request.flightDepartureAt);

  if (localDateAt(requestedAt, hotel.timeZone) !== request.pickupDate) {
    return unavailable(
      "PICKUP_DATE_NOT_TODAY",
      `The selected pickup date must be today at ${hotel.name} (${hotel.timeZone}).`,
    );
  }

  if (
    localTimeAt(requestedAt, hotel.timeZone) > hotel.sameDayCutoffLocalTime
  ) {
    return unavailable(
      "CUTOFF_PASSED",
      `The same-day request cut-off at ${hotel.name} is ${hotel.sameDayCutoffLocalTime} local time; the request arrived at ${localTimeAt(requestedAt, hotel.timeZone)}.`,
    );
  }

  const pickupWindowEndAt = localDateTimeToEpoch(
    request.pickupDate,
    route.pickupWindowEndLocalTime,
    hotel.timeZone,
  );
  if (requestedAt > pickupWindowEndAt) {
    return unavailable(
      "PICKUP_WINDOW_PASSED",
      `The courier pickup window ended at ${route.pickupWindowEndLocalTime} local time.`,
    );
  }

  if (
    request.bagCount > route.maxBagCount ||
    request.totalWeightKg > route.maxTotalWeightKg
  ) {
    return unavailable(
      "BAGGAGE_LIMIT_EXCEEDED",
      `This route accepts up to ${route.maxBagCount} bags and ${route.maxTotalWeightKg} kg total.`,
    );
  }

  if (request.bagCount > route.remainingBagCapacity) {
    return unavailable(
      "CAPACITY_UNAVAILABLE",
      `Only ${route.remainingBagCapacity} bag slot(s) remain on this route; ${request.bagCount} requested.`,
    );
  }

  const pickupStartAt = localDateTimeToEpoch(
    request.pickupDate,
    route.pickupWindowStartLocalTime,
    hotel.timeZone,
  );
  const pickupEndAt = localDateTimeToEpoch(
    request.pickupDate,
    route.pickupWindowEndLocalTime,
    hotel.timeZone,
  );
  const estimatedArrivalAt = pickupEndAt + route.transitMinutes * 60_000;

  if (localDateAt(estimatedArrivalAt, airport.timeZone) !== request.pickupDate) {
    return unavailable(
      "SAME_DAY_ARRIVAL_NOT_POSSIBLE",
      `The estimated courier arrival falls outside the pickup date ${request.pickupDate}.`,
    );
  }

  const flightBufferMinutes = Math.floor(
    (flightDepartureAt - estimatedArrivalAt) / 60_000,
  );
  if (flightBufferMinutes < route.minimumFlightBufferMinutes) {
    return unavailable(
      "FLIGHT_TOO_SOON",
      `The estimated airport arrival leaves ${Math.max(0, flightBufferMinutes)} minutes before departure; at least ${route.minimumFlightBufferMinutes} minutes are required.`,
    );
  }

  return {
    available: true,
    reasonCode: "ELIGIBLE_SAME_DAY",
    explanation: `Same-day delivery is available from ${hotel.name} to ${airport.name}, Terminal ${request.terminal}. The request is before the cut-off, the route has capacity, and the flight buffer meets the ${route.minimumFlightBufferMinutes}-minute minimum.`,
    pickupWindow: {
      start: epochToZonedDateTime(pickupStartAt, hotel.timeZone),
      end: epochToZonedDateTime(pickupEndAt, hotel.timeZone),
    },
    estimatedArrival: epochToZonedDateTime(estimatedArrivalAt, airport.timeZone),
    flightBufferMinutes,
  };
}

function validateRequest(request: BaggageRequest): string | undefined {
  if (
    !request ||
    !request.hotelId?.trim() ||
    !request.airportCode?.trim() ||
    !request.terminal?.trim()
  ) {
    return "Hotel, airport, and terminal are required.";
  }

  if (!isValidLocalDate(request.pickupDate)) {
    return "pickupDate must be a valid calendar date in YYYY-MM-DD format.";
  }

  if (
    !isValidZonedDateTime(request.requestedAt) ||
    !isValidZonedDateTime(request.flightDepartureAt)
  ) {
    return "requestedAt and flightDepartureAt must be valid ISO-8601 timestamps with a timezone offset.";
  }

  if (Date.parse(request.flightDepartureAt) <= Date.parse(request.requestedAt)) {
    return "flightDepartureAt must be later than requestedAt.";
  }

  if (!Number.isInteger(request.bagCount) || request.bagCount < 1) {
    return "bagCount must be a positive whole number.";
  }

  if (!Number.isFinite(request.totalWeightKg) || request.totalWeightKg <= 0) {
    return "totalWeightKg must be a positive number.";
  }

  return undefined;
}

function unavailable(
  reasonCode: UnavailableReasonCode,
  explanation: string,
): AvailabilityResult {
  return { available: false, reasonCode, explanation };
}

// Keep mock configuration errors visible during development.
for (const hotel of mockAvailabilityData.hotels) {
  if (!isValidLocalTime(hotel.sameDayCutoffLocalTime)) {
    throw new Error(`Invalid cut-off time configured for hotel ${hotel.id}.`);
  }
}

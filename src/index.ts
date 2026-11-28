import { checkSameDayAvailability } from "./availability/check-same-day-availability.js";
import type { BaggageRequest } from "./domain/models.js";

const exampleRequest: BaggageRequest = {
  hotelId: "hotel-sakura",
  airportCode: "HND",
  terminal: "3",
  pickupDate: "2026-12-01",
  requestedAt: "2026-12-01T08:00:00+09:00",
  flightDepartureAt: "2026-12-01T20:00:00+09:00",
  bagCount: 2,
  totalWeightKg: 36,
};

console.log(JSON.stringify(checkSameDayAvailability(exampleRequest), null, 2));

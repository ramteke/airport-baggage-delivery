import { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import { checkSameDayAvailability } from "../availability/check-same-day-availability.js";
import { mockAvailabilityData } from "../data/mock-data.js";
import type { BaggageRequest } from "../domain/models.js";

const baggageRequestSchema = z.object({
  hotelId: z.string().min(1).describe("Hotel identifier, e.g. hotel-sakura"),
  airportCode: z.string().length(3).describe("Three-letter airport code, e.g. HND"),
  terminal: z.string().min(1).describe("Airport terminal, e.g. 3"),
  pickupDate: z.iso.date().describe("Pickup date in the hotel's local timezone"),
  requestedAt: z.iso.datetime({ offset: true }).describe(
    "When the availability request is made; must include a timezone offset",
  ),
  flightDepartureAt: z.iso.datetime({ offset: true }).describe(
    "Flight departure timestamp; must include a timezone offset",
  ),
  bagCount: z.number().int().positive(),
  totalWeightKg: z.number().positive(),
});

const serviceAreaSchema = z.object({
  hotelId: z.string().min(1),
  airportCode: z.string().length(3),
  terminal: z.string().min(1),
});

export function createAvailabilityMcpServer(): McpServer {
  const server = new McpServer({
    name: "gatecarry-availability",
    version: "0.2.0",
  });

  server.registerTool(
    "check_hotel_service_area",
    {
      description:
        "Check whether a hotel-to-airport-terminal courier route is supported by the configured service area.",
      inputSchema: serviceAreaSchema,
    },
    async ({ hotelId, airportCode, terminal }) => {
      const hotel = mockAvailabilityData.hotels.find((item) => item.id === hotelId);
      if (!hotel) {
        return textResult({
          supported: false,
          reasonCode: "HOTEL_NOT_SUPPORTED",
          explanation: `Hotel '${hotelId}' is not in the supported hotel list.`,
        });
      }

      const airport = mockAvailabilityData.airports.find(
        (item) => item.code === airportCode,
      );
      if (!airport) {
        return textResult({
          supported: false,
          reasonCode: "AIRPORT_NOT_SUPPORTED",
          explanation: `Airport '${airportCode}' is not supported.`,
        });
      }

      if (!airport.terminals.includes(terminal)) {
        return textResult({
          supported: false,
          reasonCode: "TERMINAL_NOT_SUPPORTED",
          explanation: `Terminal ${terminal} is not listed for ${airport.name}.`,
        });
      }

      const routeExists = mockAvailabilityData.routes.some(
        (route) =>
          route.hotelId === hotelId &&
          route.airportCode === airportCode &&
          route.terminal === terminal,
      );

      return textResult({
        supported: routeExists,
        reasonCode: routeExists ? "ROUTE_SUPPORTED" : "ROUTE_NOT_SUPPORTED",
        explanation: routeExists
          ? `A courier route is configured from ${hotel.name} to ${airport.name}, Terminal ${terminal}.`
          : `No courier route is configured from ${hotel.name} to ${airport.name}, Terminal ${terminal}.`,
      });
    },
  );

  server.registerTool(
    "get_same_day_cutoff",
    {
      description:
        "Get the same-day luggage delivery request cut-off time and timezone for a supported hotel.",
      inputSchema: z.object({ hotelId: z.string().min(1) }),
    },
    async ({ hotelId }) => {
      const hotel = mockAvailabilityData.hotels.find((item) => item.id === hotelId);
      return textResult(
        hotel
          ? {
              found: true,
              hotelId: hotel.id,
              hotelName: hotel.name,
              cutOffLocalTime: hotel.sameDayCutoffLocalTime,
              timeZone: hotel.timeZone,
            }
          : {
              found: false,
              reasonCode: "HOTEL_NOT_SUPPORTED",
              explanation: `Hotel '${hotelId}' is not in the supported hotel list.`,
            },
      );
    },
  );

  server.registerTool(
    "check_courier_capacity",
    {
      description:
        "Check remaining courier bag capacity for a hotel-to-airport-terminal route.",
      inputSchema: serviceAreaSchema.extend({
        bagCount: z.number().int().positive(),
      }),
    },
    async ({ hotelId, airportCode, terminal, bagCount }) => {
      const route = mockAvailabilityData.routes.find(
        (item) =>
          item.hotelId === hotelId &&
          item.airportCode === airportCode &&
          item.terminal === terminal,
      );

      if (!route) {
        return textResult({
          available: false,
          reasonCode: "ROUTE_NOT_SUPPORTED",
          explanation: "No courier route is configured for this hotel and terminal.",
        });
      }

      const available = bagCount <= route.remainingBagCapacity;
      return textResult({
        available,
        reasonCode: available ? "CAPACITY_AVAILABLE" : "CAPACITY_UNAVAILABLE",
        remainingBagCapacity: route.remainingBagCapacity,
        requestedBagCount: bagCount,
        explanation: available
          ? `The route has capacity for ${bagCount} bag(s).`
          : `Only ${route.remainingBagCapacity} bag slot(s) remain; ${bagCount} requested.`,
      });
    },
  );

  server.registerTool(
    "check_same_day_availability",
    {
      description:
        "Determine whether baggage can be delivered from a hotel to an airport on the requested day. Returns an explanation and, when eligible, the pickup window and estimated arrival.",
      inputSchema: baggageRequestSchema,
    },
    async (input) =>
      textResult(checkSameDayAvailability(input as BaggageRequest)),
  );

  return server;
}

function textResult(value: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }] };
}

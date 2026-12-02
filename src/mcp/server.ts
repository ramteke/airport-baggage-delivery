import { McpServer } from "@modelcontextprotocol/server";
import { randomUUID } from "node:crypto";
import * as z from "zod/v4";
import { checkSameDayAvailability } from "../availability/check-same-day-availability.js";
import type { BaggageRequest, BookingStatus } from "../domain/models.js";
import { searchPolicies } from "../rag/policy-retriever.js";
import { MockOperationalDataProvider, type OperationalDataProvider } from "../integrations/operational-provider.js";
import { getCurrentInstant } from "../config/clock.js";
import { epochToZonedDateTime } from "../time/zoned-date-time.js";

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

const bookingStatusSchema = z.enum([
  "BOOKED",
  "PICKUP_SCHEDULED",
  "PICKED_UP",
  "IN_TRANSIT",
  "DELIVERED",
  "DELAYED",
  "CANCELLED",
]);

export function createAvailabilityMcpServer(
  operationalProvider: OperationalDataProvider = new MockOperationalDataProvider(),
): McpServer {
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
    async ({ hotelId, airportCode, terminal }) => runTool(
      operationalProvider,
      "check_hotel_service_area",
      async () => {
      const data = await operationalProvider.getAvailabilityData();
      const hotel = data.hotels.find((item) => item.id === hotelId);
      if (!hotel) {
        return textResult({
          supported: false,
          reasonCode: "HOTEL_NOT_SUPPORTED",
          explanation: `Hotel '${hotelId}' is not in the supported hotel list.`,
        });
      }

      const airport = data.airports.find(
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

      const routeExists = data.routes.some(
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
    ),
  );

  server.registerTool(
    "get_same_day_cutoff",
    {
      description:
        "Get the same-day luggage delivery request cut-off time and timezone for a supported hotel.",
      inputSchema: z.object({ hotelId: z.string().min(1) }),
    },
    async ({ hotelId }) => runTool(
      operationalProvider,
      "get_same_day_cutoff",
      async () => {
      const data = await operationalProvider.getAvailabilityData();
      const hotel = data.hotels.find((item) => item.id === hotelId);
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
    ),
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
    async ({ hotelId, airportCode, terminal, bagCount }) => runTool(
      operationalProvider,
      "check_courier_capacity",
      async () => {
      const availabilityData = await operationalProvider.getCurrentAvailabilityData();
      const route = availabilityData.routes.find(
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
    ),
  );

  server.registerTool(
    "check_same_day_availability",
    {
      description:
        "Determine whether baggage can be delivered from a hotel to an airport on the requested day. Returns an explanation and, when eligible, the pickup window and estimated arrival.",
      inputSchema: baggageRequestSchema,
    },
    async (input) => runTool(operationalProvider, "check_same_day_availability", async () => {
      const availabilityData = await operationalProvider.getCurrentAvailabilityData();
      const request = requestAtServerTime(input as BaggageRequest, availabilityData);
      return textResult(checkSameDayAvailability(request, availabilityData));
    }),
  );

  server.registerTool(
    "search_baggage_policies",
    {
      description: "Search local baggage delivery policies and return cited passages. This does not provide live capacity or route status.",
      inputSchema: z.object({
        query: z.string().min(2).describe("Question about baggage, hotel pickup, same-day cut-offs, or airport handoff"),
        limit: z.number().int().min(1).max(5).optional(),
      }),
    },
    async ({ query, limit }) => runTool(
      operationalProvider,
      "search_baggage_policies",
      async () => textResult(searchPolicies(query, limit)),
    ),
  );

  server.registerTool(
    "quote_baggage_delivery",
    {
      description: "Re-check eligibility and calculate a mock delivery quote. A quote is not a booking.",
      inputSchema: baggageRequestSchema,
    },
    async (input) => runTool(operationalProvider, "quote_baggage_delivery", async () => {
      const availabilityData = await operationalProvider.getCurrentAvailabilityData();
      const request = requestAtServerTime(input as BaggageRequest, availabilityData);
      return textResult(await operationalProvider.quoteDelivery(request));
    }),
  );

  server.registerTool(
    "create_baggage_booking",
    {
      description: "Create a mock baggage booking after explicit traveler confirmation. Revalidates the quote and route capacity.",
      inputSchema: z.object({
        request: baggageRequestSchema,
        quoteId: z.string().min(1),
        idempotencyKey: z.string().min(8),
        confirmed: z.literal(true),
      }),
    },
    async ({ request, quoteId, idempotencyKey, confirmed }) => runTool(
      operationalProvider,
      "create_baggage_booking",
      async () => textResult(await operationalProvider.createBooking({
        request: request as BaggageRequest,
        quoteId,
        idempotencyKey,
        confirmed,
      })),
    ),
  );

  server.registerTool(
    "get_baggage_status",
    {
      description: "Get the current mock tracking status and status history for a booking reference.",
      inputSchema: z.object({ bookingId: z.string().min(1) }),
    },
    async ({ bookingId }) => runTool(
      operationalProvider,
      "get_baggage_status",
      async () => {
      const booking = await operationalProvider.getBookingStatus(bookingId);
      return textResult(booking
        ? { found: true, bookingId, status: booking.status, statusHistory: booking.statusHistory, estimatedArrival: booking.estimatedArrival }
        : { found: false, bookingId, reasonCode: "BOOKING_NOT_FOUND" });
      },
    ),
  );

  server.registerTool(
    "update_baggage_status",
    {
      description: "Record a courier tracking status update. The local mock validates state transitions; production gateways persist provider events.",
      inputSchema: z.object({ bookingId: z.string().min(1), status: bookingStatusSchema }),
    },
    async ({ bookingId, status }) => runTool(
      operationalProvider,
      "update_baggage_status",
      async () => textResult(await operationalProvider.updateBookingStatus(bookingId, status as BookingStatus)),
    ),
  );

  server.registerTool(
    "send_booking_notification",
    {
      description: "Queue a mock booking notification in the local outbox. No email or SMS is sent.",
      inputSchema: z.object({ bookingId: z.string().min(1), message: z.string().min(1).max(500) }),
    },
    async ({ bookingId, message }) => runTool(
      operationalProvider,
      "send_booking_notification",
      async () => textResult(await operationalProvider.queueBookingNotification(bookingId, message)),
    ),
  );

  server.registerTool(
    "list_booking_notifications",
    {
      description: "List queued mock notifications, optionally filtered by booking reference.",
      inputSchema: z.object({ bookingId: z.string().min(1).optional() }),
    },
    async ({ bookingId }) => runTool(
      operationalProvider,
      "list_booking_notifications",
      async () => textResult(await operationalProvider.listBookingNotifications(bookingId)),
    ),
  );

  server.registerTool(
    "get_operations_overview",
    {
      description: "Return an aggregate operations snapshot with route capacity, booking counts, and queued notification count. Contains no traveler request details.",
      inputSchema: z.object({}),
    },
    async () => runTool(
      operationalProvider,
      "get_operations_overview",
      async () => {
        const [data, bookings, notifications] = await Promise.all([
          operationalProvider.getCurrentAvailabilityData(),
          operationalProvider.listBookings(),
          operationalProvider.listBookingNotifications(),
        ]);
        const statuses: BookingStatus[] = [
          "BOOKED", "PICKUP_SCHEDULED", "PICKED_UP", "IN_TRANSIT", "DELIVERED", "DELAYED", "CANCELLED",
        ];
        const bookingCounts = Object.fromEntries(
          statuses.map((status) => [status, bookings.filter((booking) => booking.status === status).length]),
        );
        return textResult({
          mode: operationalProvider.mode,
          generatedAt: new Date().toISOString(),
          routeCapacity: data.routes.map((route) => ({
            hotel: data.hotels.find((hotel) => hotel.id === route.hotelId)?.name ?? route.hotelId,
            airport: data.airports.find((airport) => airport.code === route.airportCode)?.name ?? route.airportCode,
            terminal: route.terminal,
            remainingBagCapacity: route.remainingBagCapacity,
          })),
          bookingCounts,
          queuedNotifications: notifications.filter((notification) => notification.state === "QUEUED").length,
        });
      },
    ),
  );

  return server;
}

function textResult(value: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }] };
}

function requestAtServerTime(
  request: BaggageRequest,
  data: Awaited<ReturnType<OperationalDataProvider["getAvailabilityData"]>>,
): BaggageRequest {
  const hotel = data.hotels.find((item) => item.id === request.hotelId);
  if (!hotel) return request;
  return {
    ...request,
    requestedAt: epochToZonedDateTime(getCurrentInstant(), hotel.timeZone),
  };
}

async function runTool<T>(
  operationalProvider: OperationalDataProvider,
  toolName: string,
  operation: () => Promise<T>,
): Promise<T> {
  const correlationId = randomUUID();
  const startedAt = Date.now();
  try {
    await operationalProvider.authorizeToolCall(toolName);
    const result = await operation();
    console.error(JSON.stringify({
      event: "mcp.tool.completed",
      correlationId,
      toolName,
      durationMs: Date.now() - startedAt,
      outcome: "success",
    }));
    return result;
  } catch (error) {
    console.error(JSON.stringify({
      event: "mcp.tool.failed",
      correlationId,
      toolName,
      durationMs: Date.now() - startedAt,
      errorType: error instanceof Error ? error.name : "UnknownError",
    }));
    throw error;
  }
}

import { mockAvailabilityData } from "../data/mock-data.js";
import type { AvailabilityData, BaggageRequest, BookingRecord, BookingStatus, NotificationRecord } from "../domain/models.js";
import * as z from "zod/v4";
import {
  createBooking,
  getBookingStatus,
  getCurrentAvailabilityData,
  listBookings,
  listBookingNotifications,
  queueBookingNotification,
  quoteDelivery,
  updateBookingStatus,
  type DeliveryQuote,
} from "../bookings/booking-service.js";

const localTimeSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const hotelSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  timeZone: z.string().min(1),
  sameDayCutoffLocalTime: localTimeSchema,
});
const airportSchema = z.object({
  code: z.string().length(3),
  name: z.string().min(1),
  timeZone: z.string().min(1),
  terminals: z.array(z.string().min(1)),
});
const routeSchema = z.object({
  id: z.string().min(1),
  hotelId: z.string().min(1),
  airportCode: z.string().length(3),
  terminal: z.string().min(1),
  pickupWindowStartLocalTime: localTimeSchema,
  pickupWindowEndLocalTime: localTimeSchema,
  transitMinutes: z.number().int().positive(),
  remainingBagCapacity: z.number().int().nonnegative(),
  maxBagCount: z.number().int().positive(),
  maxTotalWeightKg: z.number().positive(),
  minimumFlightBufferMinutes: z.number().int().nonnegative(),
  pricePerBag: z.number().positive(),
  currency: z.string().length(3),
});
const availabilityDataSchema = z.object({
  hotels: z.array(hotelSchema),
  airports: z.array(airportSchema),
  routes: z.array(routeSchema),
});
const bookingRequestSchema = z.object({
  hotelId: z.string(), airportCode: z.string(), terminal: z.string(), pickupDate: z.iso.date(),
  requestedAt: z.iso.datetime({ offset: true }), flightDepartureAt: z.iso.datetime({ offset: true }),
  bagCount: z.number().int().positive(), totalWeightKg: z.number().positive(),
});
const bookingStatusSchema = z.enum([
  "BOOKED", "PICKUP_SCHEDULED", "PICKED_UP", "IN_TRANSIT", "DELIVERED", "DELAYED", "CANCELLED",
]);
const bookingRecordSchema = z.object({
  bookingId: z.string(), quoteId: z.string(), idempotencyKey: z.string(), routeId: z.string(),
  request: bookingRequestSchema,
  pickupWindow: z.object({ start: z.iso.datetime({ offset: true }), end: z.iso.datetime({ offset: true }) }),
  estimatedArrival: z.iso.datetime({ offset: true }), totalPrice: z.number().nonnegative(), currency: z.string(),
  status: bookingStatusSchema,
  createdAt: z.iso.datetime({ offset: true }),
  statusHistory: z.array(z.object({ status: bookingStatusSchema, changedAt: z.iso.datetime({ offset: true }) })),
});
const notificationSchema = z.object({
  notificationId: z.string(), bookingId: z.string(), channel: z.enum(["mock-outbox", "email", "sms", "chat"]),
  message: z.string(), createdAt: z.iso.datetime({ offset: true }), state: z.enum(["QUEUED", "SENT"]),
});

export interface OperationalDataProvider {
  readonly mode: "mock" | "production";
  getAvailabilityData(): Promise<AvailabilityData>;
  getCurrentAvailabilityData(): Promise<AvailabilityData>;
  quoteDelivery(request: BaggageRequest): Promise<DeliveryQuote>;
  createBooking(input: { request: BaggageRequest; quoteId: string; idempotencyKey: string; confirmed: boolean }): Promise<BookingRecord>;
  getBookingStatus(bookingId: string): Promise<BookingRecord | undefined>;
  listBookings(): Promise<BookingRecord[]>;
  updateBookingStatus(bookingId: string, status: BookingStatus): Promise<BookingRecord>;
  queueBookingNotification(bookingId: string, message: string): Promise<NotificationRecord>;
  listBookingNotifications(bookingId?: string): Promise<NotificationRecord[]>;
  authorizeToolCall(toolName: string): Promise<void>;
}

export class MockOperationalDataProvider implements OperationalDataProvider {
  readonly mode = "mock" as const;

  async getAvailabilityData(): Promise<AvailabilityData> {
    return mockAvailabilityData;
  }

  async getCurrentAvailabilityData(): Promise<AvailabilityData> {
    return getCurrentAvailabilityData();
  }

  async quoteDelivery(request: BaggageRequest): Promise<DeliveryQuote> {
    return quoteDelivery(request);
  }

  async createBooking(input: { request: BaggageRequest; quoteId: string; idempotencyKey: string; confirmed: boolean }): Promise<BookingRecord> {
    return createBooking(input);
  }

  async getBookingStatus(bookingId: string): Promise<BookingRecord | undefined> {
    return getBookingStatus(bookingId);
  }

  async listBookings(): Promise<BookingRecord[]> {
    return listBookings();
  }

  async updateBookingStatus(bookingId: string, status: BookingStatus): Promise<BookingRecord> {
    return updateBookingStatus(bookingId, status);
  }

  async queueBookingNotification(bookingId: string, message: string): Promise<NotificationRecord> {
    return queueBookingNotification(bookingId, message);
  }

  async listBookingNotifications(bookingId?: string): Promise<NotificationRecord[]> {
    return listBookingNotifications(bookingId);
  }

  async authorizeToolCall(): Promise<void> {
    // The local stdio process is launched by the trusted development host.
  }
}

export async function loadOperationalDataProvider(): Promise<OperationalDataProvider> {
  const mode = (process.env.GATECARRY_MODE ?? "mock").trim().toLowerCase();
  if (mode === "mock") return new MockOperationalDataProvider();
  if (mode !== "production") {
    throw new Error("GATECARRY_MODE must be either 'mock' or 'production'.");
  }

  const baseUrl = process.env.GATECARRY_OPERATIONS_URL?.trim();
  const bearerToken = process.env.GATECARRY_OPERATIONS_TOKEN?.trim();
  if (!baseUrl || !bearerToken) {
    throw new Error("Production mode requires GATECARRY_OPERATIONS_URL and GATECARRY_OPERATIONS_TOKEN.");
  }

  return new HttpOperationalDataProvider(baseUrl, bearerToken);
}

class HttpOperationalDataProvider implements OperationalDataProvider {
  readonly mode = "production" as const;
  private readonly baseUrl: URL;

  constructor(baseUrl: string, private readonly bearerToken: string) {
    this.baseUrl = validateBaseUrl(baseUrl);
  }

  async getAvailabilityData(): Promise<AvailabilityData> {
    const response = await this.fetchJson("/v1/availability-data", { method: "GET" });
    return parseAvailabilityData(response);
  }

  async getCurrentAvailabilityData(): Promise<AvailabilityData> {
    // The gateway must return capacity after accounting for active reservations.
    return this.getAvailabilityData();
  }

  async quoteDelivery(request: BaggageRequest): Promise<DeliveryQuote> {
    return quoteDelivery(request, await this.getCurrentAvailabilityData());
  }

  async createBooking(input: { request: BaggageRequest; quoteId: string; idempotencyKey: string; confirmed: boolean }): Promise<BookingRecord> {
    return parseBookingRecord(await this.fetchJson("/v1/bookings", {
      method: "POST",
      headers: { "content-type": "application/json", "idempotency-key": input.idempotencyKey },
      body: JSON.stringify(input),
    }));
  }

  async getBookingStatus(bookingId: string): Promise<BookingRecord | undefined> {
    const response = await this.fetchJson(`/v1/bookings/${encodeURIComponent(bookingId)}`, { method: "GET" }, true);
    return response === undefined ? undefined : parseBookingRecord(response);
  }

  async listBookings(): Promise<BookingRecord[]> {
    return z.array(bookingRecordSchema).parse(
      await this.fetchJson("/v1/bookings", { method: "GET" }),
    ) as unknown as BookingRecord[];
  }

  async updateBookingStatus(bookingId: string, status: BookingStatus): Promise<BookingRecord> {
    return parseBookingRecord(await this.fetchJson(
      `/v1/bookings/${encodeURIComponent(bookingId)}/status`,
      { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ status }) },
    ));
  }

  async queueBookingNotification(bookingId: string, message: string): Promise<NotificationRecord> {
    return parseNotification(await this.fetchJson("/v1/notifications", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ bookingId, message }),
    }));
  }

  async listBookingNotifications(bookingId?: string): Promise<NotificationRecord[]> {
    const url = new URL("/v1/notifications", this.baseUrl);
    if (bookingId) url.searchParams.set("bookingId", bookingId);
    return z.array(notificationSchema).parse(
      await this.fetchJson(url.pathname + url.search, { method: "GET" }),
    );
  }

  async authorizeToolCall(toolName: string): Promise<void> {
    const response = await this.fetchJson("/v1/authorize", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ toolName }),
    });
    if (typeof response !== "object" || response === null || !("allowed" in response) || response.allowed !== true) {
      throw new Error(`The configured operations gateway denied tool '${toolName}'.`);
    }
  }

  private async fetchJson(pathname: string, init: RequestInit, allowNotFound = false): Promise<unknown> {
    let response: Response;
    try {
      response = await fetch(new URL(pathname, this.baseUrl), {
        ...init,
        headers: {
          accept: "application/json",
          authorization: `Bearer ${this.bearerToken}`,
          ...init.headers,
        },
        signal: AbortSignal.timeout(5000),
      });
    } catch {
      throw new Error("The configured operations gateway could not be reached within 5 seconds.");
    }

    if (allowNotFound && response.status === 404) return undefined;
    if (!response.ok) {
      throw new Error(`The configured operations gateway returned HTTP ${response.status}.`);
    }
    return response.json() as Promise<unknown>;
  }
}

function validateBaseUrl(value: string): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("GATECARRY_OPERATIONS_URL must be an absolute URL.");
  }

  const localHost = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.protocol !== "https:" && !(localHost && url.protocol === "http:")) {
    throw new Error("The production operations gateway must use HTTPS (HTTP is allowed only for localhost). ");
  }
  return url;
}

function parseAvailabilityData(value: unknown): AvailabilityData {
  const parsed = availabilityDataSchema.safeParse(value);
  if (!parsed.success) {
    throw new Error("The operations gateway returned availability data that does not match the GateCarry adapter contract.");
  }
  return parsed.data as unknown as AvailabilityData;
}

function parseBookingRecord(value: unknown): BookingRecord {
  const parsed = bookingRecordSchema.safeParse(value);
  if (!parsed.success) throw new Error("The operations gateway returned a booking outside the GateCarry API contract.");
  return parsed.data as unknown as BookingRecord;
}

function parseNotification(value: unknown): NotificationRecord {
  const parsed = notificationSchema.safeParse(value);
  if (!parsed.success) throw new Error("The operations gateway returned a notification outside the GateCarry API contract.");
  return parsed.data;
}

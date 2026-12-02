import { createHash, randomUUID } from "node:crypto";
import { mkdir, open, readFile, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { checkSameDayAvailability } from "../availability/check-same-day-availability.js";
import { getCurrentInstant } from "../config/clock.js";
import { localDataDirectory } from "../config/paths.js";
import { mockAvailabilityData } from "../data/mock-data.js";
import type {
  AvailabilityData,
  AvailabilityResult,
  BaggageRequest,
  BookingRecord,
  BookingStatus,
  NotificationRecord,
} from "../domain/models.js";

interface BookingStore {
  bookings: BookingRecord[];
  notifications: NotificationRecord[];
}

export type DeliveryQuote =
  | { available: false; request: BaggageRequest; result: AvailabilityResult }
  | {
      available: true;
      request: BaggageRequest;
      quoteId: string;
      pricePerBag: number;
      totalPrice: number;
      currency: string;
      availability: Extract<AvailabilityResult, { available: true }>;
    };

const dataDirectory = localDataDirectory;
const storePath = path.join(dataDirectory, "bookings.json");
const lockPath = path.join(dataDirectory, "bookings.lock");

export async function getCurrentAvailabilityData(
  baseData: AvailabilityData = mockAvailabilityData,
): Promise<AvailabilityData> {
  const store = await readStore();
  return availabilityDataFor(store, baseData);
}

export async function quoteDelivery(
  request: BaggageRequest,
  baseData: AvailabilityData = mockAvailabilityData,
): Promise<DeliveryQuote> {
  const availabilityData = await getCurrentAvailabilityData(baseData);
  const result = checkSameDayAvailability(request, availabilityData);
  if (!result.available) return { available: false, request, result };

  const route = availabilityData.routes.find(
    (item) =>
      item.hotelId === request.hotelId &&
      item.airportCode === request.airportCode &&
      item.terminal === request.terminal,
  );
  if (!route) throw new Error("Availability succeeded but the matching courier route is missing.");

  const pricePerBag = route.pricePerBag;
  return {
    available: true,
    request,
    quoteId: createQuoteId(request, pricePerBag, route.currency),
    pricePerBag,
    totalPrice: pricePerBag * request.bagCount,
    currency: route.currency,
    availability: result,
  };
}

export async function createBooking(input: {
  request: BaggageRequest;
  quoteId: string;
  idempotencyKey: string;
  confirmed: boolean;
}, baseData: AvailabilityData = mockAvailabilityData): Promise<BookingRecord> {
  if (!input.confirmed) throw new Error("Traveler confirmation is required before booking.");

  return mutateStore(async (store) => {
    const existing = store.bookings.find(
      (booking) => booking.idempotencyKey === input.idempotencyKey,
    );
    if (existing) {
      if (existing.quoteId !== input.quoteId || JSON.stringify(existing.request) !== JSON.stringify(input.request)) {
        throw new Error("Idempotency key was already used for a different booking request.");
      }
      return existing;
    }

    const ageMs = getCurrentInstant() - Date.parse(input.request.requestedAt);
    if (ageMs < 0 || ageMs > 15 * 60_000) {
      throw new Error("The quote has expired; check availability and request a new quote.");
    }

    const availabilityData = availabilityDataFor(store, baseData);
    const availability = checkSameDayAvailability(input.request, availabilityData);
    if (!availability.available) {
      throw new Error(`Booking is no longer eligible: ${availability.reasonCode}. ${availability.explanation}`);
    }

    const route = availabilityData.routes.find(
      (item) =>
        item.hotelId === input.request.hotelId &&
        item.airportCode === input.request.airportCode &&
        item.terminal === input.request.terminal,
    );
    if (!route) throw new Error("No courier route exists for this quote.");

    const expectedQuoteId = createQuoteId(input.request, route.pricePerBag, route.currency);
    if (input.quoteId !== expectedQuoteId) {
      throw new Error("The supplied quote does not match this request or route price.");
    }

    const now = new Date(getCurrentInstant()).toISOString();
    const booking: BookingRecord = {
      bookingId: `GC-${randomUUID().slice(0, 8).toUpperCase()}`,
      quoteId: input.quoteId,
      idempotencyKey: input.idempotencyKey,
      routeId: route.id,
      request: input.request,
      pickupWindow: availability.pickupWindow,
      estimatedArrival: availability.estimatedArrival,
      totalPrice: route.pricePerBag * input.request.bagCount,
      currency: route.currency,
      status: "BOOKED",
      createdAt: now,
      statusHistory: [{ status: "BOOKED", changedAt: now }],
    };

    store.bookings.push(booking);
    store.notifications.push(makeNotification(booking, `Booking ${booking.bookingId} is confirmed.`));
    return booking;
  });
}

export async function getBookingStatus(bookingId: string): Promise<BookingRecord | undefined> {
  const store = await readStore();
  return store.bookings.find((booking) => booking.bookingId === bookingId);
}

export async function listBookings(): Promise<BookingRecord[]> {
  return (await readStore()).bookings;
}

export async function updateBookingStatus(
  bookingId: string,
  nextStatus: BookingStatus,
): Promise<BookingRecord> {
  return mutateStore(async (store) => {
    const booking = store.bookings.find((item) => item.bookingId === bookingId);
    if (!booking) throw new Error(`Booking '${bookingId}' was not found.`);
    if (booking.status === nextStatus) return booking;
    if (!allowedTransitions[booking.status].includes(nextStatus)) {
      throw new Error(`Status transition ${booking.status} -> ${nextStatus} is not allowed.`);
    }

    booking.status = nextStatus;
    booking.statusHistory.push({ status: nextStatus, changedAt: new Date(getCurrentInstant()).toISOString() });
    store.notifications.push(
      makeNotification(booking, `Booking ${booking.bookingId} status: ${nextStatus}.`),
    );
    return booking;
  });
}

export async function queueBookingNotification(
  bookingId: string,
  message: string,
): Promise<NotificationRecord> {
  return mutateStore(async (store) => {
    const booking = store.bookings.find((item) => item.bookingId === bookingId);
    if (!booking) throw new Error(`Booking '${bookingId}' was not found.`);
    const notification: NotificationRecord = {
      notificationId: randomUUID(),
      bookingId,
      channel: "mock-outbox",
      message,
      createdAt: new Date(getCurrentInstant()).toISOString(),
      state: "QUEUED",
    };
    store.notifications.push(notification);
    return notification;
  });
}

export async function listBookingNotifications(bookingId?: string): Promise<NotificationRecord[]> {
  const store = await readStore();
  return bookingId
    ? store.notifications.filter((notification) => notification.bookingId === bookingId)
    : store.notifications;
}

function availabilityDataFor(
  store: BookingStore,
  baseData: AvailabilityData = mockAvailabilityData,
): AvailabilityData {
  return {
    ...baseData,
    routes: baseData.routes.map((route) => {
      const occupied = store.bookings
        .filter((booking) => booking.routeId === route.id && !["DELIVERED", "CANCELLED"].includes(booking.status))
        .reduce((sum, booking) => sum + booking.request.bagCount, 0);
      return { ...route, remainingBagCapacity: Math.max(0, route.remainingBagCapacity - occupied) };
    }),
  };
}

function createQuoteId(request: BaggageRequest, pricePerBag: number, currency: string): string {
  const canonicalRequest = {
    hotelId: request.hotelId,
    airportCode: request.airportCode,
    terminal: request.terminal,
    pickupDate: request.pickupDate,
    requestedAt: request.requestedAt,
    flightDepartureAt: request.flightDepartureAt,
    bagCount: request.bagCount,
    totalWeightKg: request.totalWeightKg,
    pricePerBag,
    currency,
  };
  const digest = createHash("sha256").update(JSON.stringify(canonicalRequest)).digest("hex").slice(0, 16);
  return `QT-${digest.toUpperCase()}`;
}

const allowedTransitions: Record<BookingStatus, BookingStatus[]> = {
  BOOKED: ["PICKUP_SCHEDULED", "DELAYED", "CANCELLED"],
  PICKUP_SCHEDULED: ["PICKED_UP", "DELAYED", "CANCELLED"],
  PICKED_UP: ["IN_TRANSIT", "DELAYED"],
  IN_TRANSIT: ["DELIVERED", "DELAYED"],
  DELAYED: ["PICKUP_SCHEDULED", "PICKED_UP", "IN_TRANSIT", "DELIVERED", "CANCELLED"],
  DELIVERED: [],
  CANCELLED: [],
};

function makeNotification(booking: BookingRecord, message: string): NotificationRecord {
  return {
    notificationId: randomUUID(),
    bookingId: booking.bookingId,
    channel: "mock-outbox",
    message,
    createdAt: new Date(getCurrentInstant()).toISOString(),
    state: "QUEUED",
  };
}

async function mutateStore<T>(mutation: (store: BookingStore) => Promise<T>): Promise<T> {
  await mkdir(dataDirectory, { recursive: true });
  const startedAt = Date.now();
  let lock;
  while (!lock) {
    try {
      lock = await open(lockPath, "wx");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      if (Date.now() - startedAt > 3000) throw new Error("Booking store is busy; retry the operation.");
      await new Promise((resolve) => setTimeout(resolve, 30));
    }
  }

  try {
    const store = await readStore();
    const result = await mutation(store);
    await writeStore(store);
    return result;
  } finally {
    await lock.close();
    await unlink(lockPath).catch(() => undefined);
  }
}

async function readStore(): Promise<BookingStore> {
  try {
    return JSON.parse(await readFile(storePath, "utf8")) as BookingStore;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return { bookings: [], notifications: [] };
    }
    throw error;
  }
}

async function writeStore(store: BookingStore): Promise<void> {
  await mkdir(dataDirectory, { recursive: true });
  const tempPath = `${storePath}.${process.pid}.${randomUUID()}.tmp`;
  await writeFile(tempPath, `${JSON.stringify(store, null, 2)}\n`, "utf8");
  await rename(tempPath, storePath);
}

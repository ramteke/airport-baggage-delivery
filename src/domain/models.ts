export type LocalDate = `${number}-${number}-${number}`;
export type LocalTime = `${number}:${number}`;

/** An ISO-8601 timestamp that includes Z or an explicit UTC offset. */
export type ZonedDateTime = string;

export interface BaggageRequest {
  hotelId: string;
  airportCode: string;
  terminal: string;
  /** The hotel-local date on which the courier should collect the bags. */
  pickupDate: LocalDate;
  /** When the traveler asks for the availability check. */
  requestedAt: ZonedDateTime;
  /** The flight's scheduled departure time, including its UTC offset. */
  flightDepartureAt: ZonedDateTime;
  bagCount: number;
  totalWeightKg: number;
}

export interface Hotel {
  id: string;
  name: string;
  timeZone: string;
  sameDayCutoffLocalTime: LocalTime;
}

export interface Airport {
  code: string;
  name: string;
  timeZone: string;
  terminals: string[];
}

export interface DeliveryRoute {
  id: string;
  hotelId: string;
  airportCode: string;
  terminal: string;
  pickupWindowStartLocalTime: LocalTime;
  pickupWindowEndLocalTime: LocalTime;
  /** Estimated time from the end of the pickup window to airport arrival. */
  transitMinutes: number;
  /** Remaining capacity expressed as the number of bags the route can accept. */
  remainingBagCapacity: number;
  maxBagCount: number;
  maxTotalWeightKg: number;
  minimumFlightBufferMinutes: number;
  pricePerBag: number;
  currency: string;
}

export type BookingStatus =
  | "BOOKED"
  | "PICKUP_SCHEDULED"
  | "PICKED_UP"
  | "IN_TRANSIT"
  | "DELIVERED"
  | "DELAYED"
  | "CANCELLED";

export interface BookingRecord {
  bookingId: string;
  quoteId: string;
  idempotencyKey: string;
  routeId: string;
  request: BaggageRequest;
  pickupWindow: AvailableResult["pickupWindow"];
  estimatedArrival: ZonedDateTime;
  totalPrice: number;
  currency: string;
  status: BookingStatus;
  createdAt: ZonedDateTime;
  statusHistory: Array<{ status: BookingStatus; changedAt: ZonedDateTime }>;
}

export interface NotificationRecord {
  notificationId: string;
  bookingId: string;
  channel: "mock-outbox" | "email" | "sms" | "chat";
  message: string;
  createdAt: ZonedDateTime;
  state: "QUEUED" | "SENT";
}

export interface AvailabilityData {
  hotels: Hotel[];
  airports: Airport[];
  routes: DeliveryRoute[];
}

export type UnavailableReasonCode =
  | "INVALID_REQUEST"
  | "HOTEL_NOT_SUPPORTED"
  | "AIRPORT_NOT_SUPPORTED"
  | "TERMINAL_NOT_SUPPORTED"
  | "ROUTE_NOT_SUPPORTED"
  | "PICKUP_DATE_NOT_TODAY"
  | "CUTOFF_PASSED"
  | "PICKUP_WINDOW_PASSED"
  | "BAGGAGE_LIMIT_EXCEEDED"
  | "CAPACITY_UNAVAILABLE"
  | "SAME_DAY_ARRIVAL_NOT_POSSIBLE"
  | "FLIGHT_TOO_SOON";

export interface AvailableResult {
  available: true;
  reasonCode: "ELIGIBLE_SAME_DAY";
  explanation: string;
  pickupWindow: {
    start: ZonedDateTime;
    end: ZonedDateTime;
  };
  estimatedArrival: ZonedDateTime;
  flightBufferMinutes: number;
}

export interface UnavailableResult {
  available: false;
  reasonCode: UnavailableReasonCode;
  explanation: string;
}

export type AvailabilityResult = AvailableResult | UnavailableResult;

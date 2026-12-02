# Airport Baggage Delivery Intelligence Platform

> A multi-agent MCP architecture for checking whether a traveler can send baggage from a hotel to an airport on the same day.

![Airport baggage delivery architecture](./architecture.svg)

## Executive summary

Airport Baggage Delivery Intelligence Platform is a reference architecture for a hotel-to-airport baggage courier service, inspired by luggage delivery services commonly used by travelers in Japan.

A traveler should not need to understand courier cut-off times, hotel service areas, airport terminals, baggage restrictions, flight buffers, or delivery capacity. They should be able to ask one simple question:

> “Can I send two bags from my hotel to the airport today for my 8:00 PM flight?”

The application turns that natural-language request into a verified operational decision. It combines:

- Natural-language request handling
- Policy and procedure retrieval through RAG
- Live flight, route, capacity, and cut-off checks
- MCP-based access to external systems
- Explainable availability decisions
- Optional booking, tracking, and customer notifications

This project demonstrates how a complex, cross-system logistics workflow can be decomposed into focused agents with clear responsibilities and safe integration boundaries.

## The problem

Same-day baggage delivery looks simple from a traveler’s perspective, but the answer depends on several conditions being true at the same time:

1. The hotel must be inside the courier’s pickup service area.
2. The request must arrive before the hotel or courier cut-off time.
3. The airport and terminal must be supported.
4. The baggage must satisfy weight and size restrictions.
5. The courier must have capacity on the selected route.
6. Delivery must complete before a safe flight-departure buffer.
7. The result must be explained clearly enough for the traveler to trust it.

These rules and facts usually live in different places: policy documents, flight systems, hotel records, courier schedules, booking systems, and notification channels.

## Primary use case

### Traveler request

> “I am staying at Sakura Hotel. Can I send two 18 kg bags to Haneda Terminal 3 today? My flight departs at 8:00 PM.”

### System response

> Same-day delivery is available.
>
> - Pickup window: 10:00–11:00 AM
> - Destination: Haneda Airport, Terminal 3
> - Estimated arrival: 5:00 PM
> - Baggage: 2 bags, 36 kg total
> - Status: Available for booking
>
> The result is based on the current courier capacity, the hotel service area, the baggage policy, and the required flight safety buffer.

### Unavailable example

> Same-day delivery is not available because the pickup cut-off time has passed. The earliest available option is next-day delivery.

The application should explain *why* a request is unavailable rather than returning a generic failure message.

## Architecture

The design separates reasoning, knowledge retrieval, live operational checks, and side effects. This keeps the system understandable and makes each integration replaceable.

```text
Traveler / Hotel Desk
        |
        v
Request & Trip Agent
        |
        +-------------------- Agent collaboration --------------------+
        |                                                            |
        v                                                            v
Policy & RAG Agent --> Availability Agent --> Booking Agent --> Tracking Agent
        |                      |                    |                    |
        +----------------------+--------------------+--------------------+
                               |
                               v
                       MCP tools and resources
                               |
        +----------------------+----------------------+----------------+
        |                      |                      |                |
  Policy documents       Flight/Airport        Hotel/Courier      Booking/Notifications
  and vector index       systems               systems            and tracking systems
```

The visual version of this design is available in [`architecture.svg`](./architecture.svg).

## The five agents

### 1. Request & Trip Agent

This is the traveler-facing entry point and lightweight coordinator.

Responsibilities:

- Understand the traveler’s natural-language request
- Extract hotel, airport, terminal, date, flight time, bag count, and weight
- Ask targeted questions when information is missing
- Normalize time zones and dates
- Coordinate calls to the specialist agents
- Present a concise, user-friendly answer

Example question:

> “What time is your flight, and how many kilograms are the bags?”

### 2. Policy & RAG Agent

This agent answers questions from trusted operational documents rather than relying on model memory.

It can retrieve:

- Baggage weight and size rules
- Hotel pickup instructions
- Same-day cut-off policies
- Airport terminal delivery rules
- Restricted or fragile baggage policies
- Cancellation and refund conditions
- Courier service FAQs

It returns the relevant policy context and source references so the final answer can be explained.

### 3. Availability & Eligibility Agent

This agent makes the operational decision using structured, current data.

It checks:

- Whether the hotel is in the service area
- Whether the airport and terminal are supported
- Whether the cut-off time has passed
- Courier route capacity
- Estimated pickup and delivery time
- Minimum flight-departure buffer
- Baggage weight and size eligibility

This decision should be deterministic and rule-based wherever possible. The language model can explain the result, but it should not invent live capacity or delivery times.

### 4. Booking & Operations Agent

This agent performs actions after the traveler confirms the quote.

Responsibilities:

- Calculate the delivery price
- Create an idempotent booking
- Reserve a courier slot
- Produce a booking reference
- Record pickup instructions
- Handle cancellation or modification requests

In the initial MVP, this agent can use a mock booking service. A real courier integration can be added later without changing the traveler-facing flow.

### 5. Tracking & Customer Care Agent

This agent manages the booking after it has been created.

Responsibilities:

- Report booking status
- Send pickup and delivery notifications
- Explain delays or exceptions
- Escalate failed pickups
- Provide support using policy and booking context

Example statuses:

```text
AVAILABLE → BOOKED → PICKUP_SCHEDULED → PICKED_UP → IN_TRANSIT → DELIVERED
                                      └──────────────→ DELAYED / CANCELLED
```

## What RAG does

Retrieval-Augmented Generation is used for stable, document-based knowledge.

### RAG pipeline

```text
Policies and manuals
        ↓
Document parsing and chunking
        ↓
Metadata and local term index
        ↓
Weighted lexical retrieval
        ↓
Relevant policy context
        ↓
Cited explanation for the traveler
```

The retrieved content should include metadata such as:

- Document name
- Policy version
- Section title
- Airport or service area
- Effective date
- Access classification

### What RAG should not do

RAG is not the source of truth for live operational facts. It should not decide whether a courier has an available slot or whether a route is currently delayed. Those facts should come from MCP tools connected to operational systems.

## What MCP does

Model Context Protocol provides a consistent interface between the agents and external capabilities. Instead of embedding vendor-specific APIs inside every agent, the application exposes focused tools and resources through MCP.

### Example MCP tools

```text
check_same_day_availability
check_hotel_service_area
get_same_day_cutoff
check_courier_capacity
search_baggage_policies
quote_baggage_delivery
create_baggage_booking
get_baggage_status
update_baggage_status
send_booking_notification
list_booking_notifications
get_operations_overview
```

### Example availability contract

```json
{
  "hotelId": "hotel-sakura",
  "airportCode": "HND",
  "terminal": "3",
  "pickupDate": "2026-12-01",
  "flightDeparture": "2026-12-01T20:00:00+09:00",
  "bagCount": 2,
  "totalWeightKg": 36
}
```

```json
{
  "available": true,
  "pickupWindow": {
    "start": "2026-12-01T10:00:00+09:00",
    "end": "2026-12-01T11:00:00+09:00"
  },
  "estimatedArrival": "2026-12-01T17:00:00+09:00",
  "reasonCode": "ELIGIBLE_SAME_DAY",
  "explanation": "The hotel, airport, route, baggage weight, and flight buffer are eligible."
}
```

MCP gives the architecture several benefits:

- Agents use consistent tool contracts
- External vendors can be replaced independently
- Tools can enforce authorization and validation
- Operational actions can be audited
- Mock MCP servers can be used during development
- The same agent can work with different courier or airport systems

## End-to-end decision flow

1. The traveler submits a request through chat or a web form.
2. The Request Agent extracts the trip and baggage details.
3. Missing information is requested before any external action is attempted.
4. The Policy Agent retrieves relevant baggage and delivery rules.
5. The Availability Agent calls MCP tools for flight, hotel, route, cut-off, and capacity data.
6. The system calculates a safe delivery window and explains the decision.
7. The traveler may confirm the quote.
8. The Booking Agent creates a reservation through MCP.
9. The Tracking Agent sends status updates and handles exceptions.

## Safety and reliability principles

- Do not book until the traveler explicitly confirms.
- Do not use RAG to fabricate live availability.
- Reject requests with missing or inconsistent flight times.
- Use the airport’s local time zone for all cut-off calculations.
- Keep a safety buffer before flight departure.
- Make booking operations idempotent so retries do not create duplicates.
- Return a clear reason code for every unavailable result.
- Keep baggage and travel data protected and minimize retained personal information.
- Escalate exceptions such as lost baggage, failed pickup, or unsafe timing to a human operator.

## Incremental implementation plan

The platform is intentionally designed to be delivered in small, testable slices.

### Milestone 1 — Availability decision

- Define baggage and flight data models
- Add mock hotels, airports, routes, cut-offs, and capacity
- Implement deterministic availability rules
- Return available/unavailable with an explanation

### Milestone 2 — First MCP server

- Expose `check_same_day_availability`
- Add MCP tools for hotel coverage, cut-off, and courier capacity
- Test the tools with local mock data

### Milestone 3 — Natural-language request handling

- Add the Request & Trip Agent
- Extract structured details from a traveler’s message
- Ask for missing information
- Call the availability MCP server

### Milestone 4 — Policy RAG

- Add local baggage and delivery policy documents
- Implement retrieval with source references
- Explain eligibility decisions using the retrieved policies

### Milestone 5 — Booking and tracking

- Add quote and booking creation
- Add booking reference and status tracking
- Add email, SMS, or chat notifications

### Milestone 6 — Production integrations

- Replace mock MCP servers with courier, hotel, airport, and flight adapters
- Add authentication, authorization, observability, and operational dashboards

## Suggested MVP success criteria

The first demonstrable version is complete when a traveler can:

- Enter hotel, airport, flight time, and baggage details
- Receive an availability decision
- See the pickup window and estimated arrival time
- Understand why the request is accepted or rejected
- Ask a policy question and receive a sourced answer

Booking, payment, real courier APIs, and live tracking are deliberately deferred until this core decision flow is reliable.

## Milestone 1 implementation

Milestone 1 implements a deterministic availability check using sample hotel, airport, route, cut-off, and courier-capacity data. The sample configuration is for demonstration only; it is not live service information.

### Run the local example

Requirements: Node.js 20 or later and npm.

```bash
npm install
npm run build
npm start
```

The MCP server entry point is `src/index.ts`. Availability decisions are implemented in `src/availability/check-same-day-availability.ts`; update the sample operational data in `src/data/mock-data.ts`.

The domain checker accepts `requestedAt` with an explicit timezone offset so cut-off decisions are reproducible. At the MCP boundary, the server replaces that field with its current time in the hotel timezone to prevent callers from backdating requests. The checker returns either an eligible result with a pickup window and estimated airport arrival, or an unavailable result with a reason code such as `CUTOFF_PASSED`, `CAPACITY_UNAVAILABLE`, or `FLIGHT_TOO_SOON`.

## Milestone 2 implementation

The project exposes the availability workflow through a local stdio MCP server using the official TypeScript server SDK.

Available tools:

- `check_same_day_availability` - run the complete deterministic eligibility check
- `check_hotel_service_area` - check hotel, airport, terminal, and route support
- `get_same_day_cutoff` - retrieve a hotel's local same-day cut-off and timezone
- `check_courier_capacity` - check remaining bag capacity for a route

After building, run `npm start` from the project folder. The process waits for an MCP host on stdio; protocol messages use stdout, and startup diagnostics use stderr. To inspect the tools locally, run:

```bash
npx @modelcontextprotocol/inspector node dist/index.js
```

The tools currently use the sample records in `src/data/mock-data.ts`; no external courier, hotel, or airport service is contacted.

## Milestone 3 implementation

The Request Agent is a local, deterministic chat flow for the MVP. It recognizes the configured Sakura Hotel, Haneda/Narita airports, terminal numbers, `today`/`tomorrow`/ISO dates, 12- or 24-hour flight times, and bag counts and weights. It asks focused follow-up questions for missing fields, then connects to the availability server as an MCP client and calls `check_same_day_availability`.

Run `npm run build` and then `npm run chat`. Example request:

```text
Can I send two 18 kg bags from Sakura Hotel to Haneda Terminal 3 today? My flight is at 8 PM.
```

The parser is intentionally rule-based and limited to the mock data in this milestone; it does not call an LLM or claim to understand arbitrary phrasing. The Request Agent uses the MCP TypeScript client over stdio, so the availability decision remains owned by the MCP server.

## Milestone 4 implementation — Policy RAG

Local policy Markdown is split into heading-based chunks and ranked with weighted lexical retrieval. The MCP tool `search_baggage_policies` returns extractive passages with source file, section, and relevance score; the Request Agent selects a policy query based on the availability outcome and displays the citations. This MVP uses no embedding service or LLM, so it does not invent a generated answer when retrieval finds no supporting passage.

Policy sources are in `knowledge/policies/`. Add or edit Markdown there; each second-level heading becomes a separately retrievable passage.

## Milestone 5 implementation — Quote, booking, and tracking

- `quote_baggage_delivery` rechecks availability and calculates a demonstration price from the route's per-bag rate.
- The chat CLI asks for explicit confirmation before calling `create_baggage_booking`.
- Bookings are idempotent, capacity is reduced by active bookings, and records persist locally in `.data/bookings.json` (ignored by Git).
- `get_baggage_status` returns status history. `update_baggage_status` validates the transition sequence for the local mock.
- Booking and status changes queue notification records. `send_booking_notification` and `list_booking_notifications` work with the local mock outbox; they do not send email or SMS.
- `npm run ops` displays a local aggregate operations dashboard with route capacity, booking counts, and queued notifications.

## Milestone 6 implementation — Provider gateway, access control, and observability

The server supports `GATECARRY_MODE=mock` (default) or a provider-neutral HTTPS operations gateway. The gateway adapter returns the normalized hotel, airport, route, cut-off, capacity, flight-buffer, and pricing data shape validated in `src/integrations/operational-provider.ts`. It also owns booking, tracking, notification, and tool authorization for production mode.

Set `GATECARRY_MODE=production`, `GATECARRY_OPERATIONS_URL`, and `GATECARRY_OPERATIONS_TOKEN` in the server environment. Production mode fails closed without both URL and bearer token, requires HTTPS (HTTP only for localhost), applies a five-second timeout, validates responses, and never writes the token to logs. The normalized gateway contract is:

```text
GET    /v1/availability-data
POST   /v1/authorize                 { "toolName": "..." } -> { "allowed": true|false }
POST   /v1/bookings                  idempotency-key header; booking request body
GET    /v1/bookings/{bookingId}
GET    /v1/bookings
PATCH  /v1/bookings/{bookingId}/status   { "status": "IN_TRANSIT" }
POST   /v1/notifications             { "bookingId": "...", "message": "..." }
GET    /v1/notifications[?bookingId=...]
```

Every MCP tool call emits a structured completion/failure event to stderr with a correlation ID, tool name, duration, and outcome—without request payloads. `npm run ops` provides a local operations dashboard. No vendor-specific API, account, or credentials were provided, so connecting the gateway to real courier, hotel, airline, and notification vendors remains an adapter deployment task; the repository includes the normalized, authenticated boundary rather than fabricating vendor endpoints.


/**
 * A deterministic clock override for local mock demos only. Production mode
 * always uses the system clock so a client cannot time-travel a request.
 */
export function getCurrentInstant(): number {
  const override = process.env.GATECARRY_MOCK_NOW;
  if ((process.env.GATECARRY_MODE ?? "mock").trim().toLowerCase() !== "production" && override) {
    if (!/(?:Z|[+-]\d{2}:\d{2})$/i.test(override)) {
      throw new Error("GATECARRY_MOCK_NOW must be an ISO timestamp with an explicit timezone offset.");
    }
    const instant = Date.parse(override);
    if (!Number.isFinite(instant)) throw new Error("GATECARRY_MOCK_NOW is not a valid timestamp.");
    return instant;
  }
  return Date.now();
}

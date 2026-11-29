import type { LocalDate, LocalTime, ZonedDateTime } from "../domain/models.js";

const dateTimePattern =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;
const localDatePattern = /^(\d{4})-(\d{2})-(\d{2})$/;
const localTimePattern = /^(\d{2}):(\d{2})$/;

interface DateTimeParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

export function isValidLocalDate(value: string): value is LocalDate {
  const match = localDatePattern.exec(value);
  if (!match) return false;

  const [, year, month, day] = match;
  const date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  return (
    date.getUTCFullYear() === Number(year) &&
    date.getUTCMonth() === Number(month) - 1 &&
    date.getUTCDate() === Number(day)
  );
}

export function isValidLocalTime(value: string): value is LocalTime {
  const match = localTimePattern.exec(value);
  if (!match) return false;

  const hour = Number(match[1]);
  const minute = Number(match[2]);
  return hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59;
}

export function isValidZonedDateTime(value: string): value is ZonedDateTime {
  const match = dateTimePattern.exec(value);
  if (!match) return false;

  const [, year, month, day, hour, minute, second = "0", offset = ""] = match;
  const localDate = `${year}-${month}-${day}`;
  const validClock =
    Number(hour) <= 23 && Number(minute) <= 59 && Number(second) <= 59;
  const validOffset =
    offset === "Z" ||
    (Number(offset.slice(1, 3)) <= 23 && Number(offset.slice(4, 6)) <= 59);

  return (
    isValidLocalDate(localDate) &&
    validClock &&
    validOffset &&
    Number.isFinite(Date.parse(value))
  );
}

export function localDateAt(instant: number, timeZone: string): LocalDate {
  const parts = getDateTimeParts(instant, timeZone);
  return formatDate(parts);
}

export function localTimeAt(instant: number, timeZone: string): LocalTime {
  const parts = getDateTimeParts(instant, timeZone);
  return `${pad(parts.hour)}:${pad(parts.minute)}` as LocalTime;
}

export function localDateTimeToEpoch(
  date: LocalDate,
  time: LocalTime,
  timeZone: string,
): number {
  if (!isValidLocalDate(date) || !isValidLocalTime(time)) {
    throw new RangeError("Invalid local date or time.");
  }

  const [year, month, day] = date.split("-").map(Number);
  const [hour, minute] = time.split(":").map(Number);
  const desiredLocalAsUtc = Date.UTC(year!, month! - 1, day!, hour!, minute!);
  let candidate = desiredLocalAsUtc;

  // Iterate to account for the timezone offset on this particular date.
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const actualLocal = getDateTimeParts(candidate, timeZone);
    const actualLocalAsUtc = Date.UTC(
      actualLocal.year,
      actualLocal.month - 1,
      actualLocal.day,
      actualLocal.hour,
      actualLocal.minute,
      actualLocal.second,
    );
    const adjustment = desiredLocalAsUtc - actualLocalAsUtc;
    if (adjustment === 0) return candidate;
    candidate += adjustment;
  }

  const finalParts = getDateTimeParts(candidate, timeZone);
  if (
    finalParts.year !== year ||
    finalParts.month !== month ||
    finalParts.day !== day ||
    finalParts.hour !== hour ||
    finalParts.minute !== minute
  ) {
    throw new RangeError(`Local time does not exist in timezone ${timeZone}.`);
  }

  return candidate;
}

export function epochToZonedDateTime(
  instant: number,
  timeZone: string,
): ZonedDateTime {
  const parts = getDateTimeParts(instant, timeZone);
  const localAsUtc = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second,
  );
  const offsetMinutes = Math.round((localAsUtc - instant) / 60_000);
  const sign = offsetMinutes >= 0 ? "+" : "-";
  const absoluteOffset = Math.abs(offsetMinutes);
  const offset = `${sign}${pad(Math.floor(absoluteOffset / 60))}:${pad(absoluteOffset % 60)}`;

  return `${formatDate(parts)}T${pad(parts.hour)}:${pad(parts.minute)}:${pad(parts.second)}${offset}`;
}

function getDateTimeParts(instant: number, timeZone: string): DateTimeParts {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(instant));
  const values = new Map(parts.map((part) => [part.type, part.value]));

  return {
    year: Number(values.get("year")),
    month: Number(values.get("month")),
    day: Number(values.get("day")),
    hour: Number(values.get("hour")),
    minute: Number(values.get("minute")),
    second: Number(values.get("second")),
  };
}

function formatDate(parts: Pick<DateTimeParts, "year" | "month" | "day">): LocalDate {
  return `${parts.year}-${pad(parts.month)}-${pad(parts.day)}` as LocalDate;
}

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

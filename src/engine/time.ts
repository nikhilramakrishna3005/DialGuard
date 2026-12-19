import { DateTime, IANAZone } from "luxon";

/** The instant in a zone. Locale is fixed so output never depends on the host. */
export function localTime(millis: number, zone: string): DateTime {
  return DateTime.fromMillis(millis, { zone, locale: "en-US" });
}

export function toMillis(iso: string): number {
  return DateTime.fromISO(iso, { setZone: true }).toMillis();
}

export function toIso(millis: number): string {
  return new Date(millis).toISOString();
}

export function isValidZone(zone: string): boolean {
  return IANAZone.isValidZone(zone);
}

/** The shared answer if every zone agrees, otherwise "unknown". */
export function agree<T>(answers: T[]): T | "unknown" {
  return answers.length > 0 && answers.every((a) => a === answers[0])
    ? answers[0]
    : "unknown";
}

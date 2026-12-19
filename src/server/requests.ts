import { createHash } from "node:crypto";

import { z } from "zod";

import { instantSchema, subjectSchema } from "@/engine";
import { ServiceError } from "./errors";

// Ids are lower-cased so the same request always has the same hash.
const id = z.uuid().toLowerCase();

// No control characters: Postgres can't store a null byte in text.
const label = (max: number) =>
  z.string().trim().min(1).max(max).regex(/^\P{Cc}*$/u);

// strictObject: unknown fields are rejected, including any organization id.
const dialSchema = z.strictObject({
  contactId: id,
  phoneNumberId: id,
  subject: subjectSchema,
  callType: z.literal("commercial_solicitation"),
  // Null or missing means the product line is not known.
  productLine: label(50)
    .nullish()
    .transform((line) => line ?? null),
  // Null means "now", which the server decides.
  effectiveAt: instantSchema
    .transform((iso) => new Date(iso).toISOString())
    .refine((iso) => iso.startsWith("20"), "Must be between 2000 and 2099")
    .nullish()
    .transform((iso) => iso ?? null),
});
export type DialRequest = z.output<typeof dialSchema>;

const optOutSchema = z.discriminatedUnion("scope", [
  z.strictObject({
    contactId: id,
    scope: z.literal("contact"),
    source: label(100),
  }),
  z.strictObject({
    contactId: id,
    scope: z.literal("number"),
    phoneNumberId: id,
    source: label(100),
  }),
]);
export type OptOutRequest = z.output<typeof optOutSchema>;

const decisionsSchema = z.strictObject({
  contactId: id,
  limit: z
    .string()
    .regex(/^\d{1,3}$/)
    .transform(Number)
    .pipe(z.number().min(1).max(100))
    .default(20),
});
export type DecisionsQuery = z.output<typeof decisionsSchema>;

const historySchema = z.strictObject({
  outcome: z.enum(["allowed", "blocked", "review_required"]).optional(),
  repId: id.optional(),
  /** Part of a prospect's name. */
  search: label(80).optional(),
  /** The last decision already shown; older ones are returned. */
  before: id.optional(),
  limit: decisionsSchema.shape.limit,
});
export type HistoryQuery = z.output<typeof historySchema>;

const sessionSchema = z.strictObject({ accessCode: z.string().min(1).max(200) });
export const parseSessionRequest = (body: unknown) => parse(sessionSchema, body);

const idempotencyKeySchema = z.string().regex(/^[\x21-\x7e]{1,200}$/);

function parse<S extends z.ZodType>(schema: S, input: unknown): z.output<S> {
  const parsed = schema.safeParse(input);
  if (parsed.success) return parsed.data;
  throw new ServiceError(
    400,
    "invalid_request",
    "The request is not valid",
    false,
    parsed.error.issues.map((issue) => ({
      path: issue.path.join("."),
      message: issue.message,
    })),
  );
}

/** A time override is a demo feature, so it is refused outside demo mode. */
export function parseDialRequest(body: unknown, demoMode: boolean) {
  const request = parse(dialSchema, body);
  if (request.effectiveAt !== null && !demoMode) {
    throw new ServiceError(
      400,
      "time_override_disabled",
      "effectiveAt is accepted only in demo mode",
    );
  }
  return request;
}

export const parseOptOut = (body: unknown) => parse(optOutSchema, body);

export const parseDecisionsQuery = (params: URLSearchParams) =>
  parse(decisionsSchema, Object.fromEntries(params));

export const parseHistoryQuery = (params: URLSearchParams) =>
  parse(historySchema, Object.fromEntries(params));

export const parseId = (value: string) => parse(id, value);

export function parseIdempotencyKey(value: string | null): string {
  if (!idempotencyKeySchema.safeParse(value).success) {
    throw new ServiceError(
      400,
      "invalid_idempotency_key",
      "An Idempotency-Key header of 1 to 200 visible ASCII characters is required",
    );
  }
  return value!;
}

/**
 * Identifies a request for idempotency. An omitted effectiveAt is hashed as
 * null, never as the current time, so a later retry has the same hash.
 */
export function requestHash(repId: string, request: DialRequest): string {
  const canonical = [
    request.contactId,
    request.phoneNumberId,
    repId,
    request.subject,
    request.callType,
    request.productLine,
    request.effectiveAt,
  ];
  return createHash("sha256").update(JSON.stringify(canonical)).digest("hex");
}

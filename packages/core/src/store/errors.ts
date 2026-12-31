import type { AppointmentStatus, SlotViolation } from "../types.js";

export const LOCK_BUCKET_MIN = 5;
const LOCK_BUCKET_MS = LOCK_BUCKET_MIN * 60_000;
export const OCCUPYING_STATUSES = new Set<AppointmentStatus>(["awaiting_confirmation", "confirmed"]);

export class DomainError extends Error {
  readonly code: string;
  readonly status: number;
  readonly violations: SlotViolation[];

  constructor(code: string, message: string, status = 400, violations: SlotViolation[] = []) {
    super(message);
    this.name = "DomainError";
    this.code = code;
    this.status = status;
    this.violations = violations;
  }
}

export function getBucketEpochMinutes(startsAtMs: number, endsAtMs: number): number[] {
  const first = Math.floor(startsAtMs / LOCK_BUCKET_MS) * LOCK_BUCKET_MIN;
  const last = Math.floor((endsAtMs - 1) / LOCK_BUCKET_MS) * LOCK_BUCKET_MIN;
  const buckets: number[] = [];
  for (let b = first; b <= last; b += LOCK_BUCKET_MIN) buckets.push(b);
  return buckets;
}

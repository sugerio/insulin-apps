import type { api } from "#shared";
import { ApiRequestError } from "../api/request.ts";
import { describeError } from "./errors.ts";
import type { Tone } from "./labels.ts";

// E-signature (docs/architecture.md, E-signature): the words the pages use for envelopes, their signers, and refusals.

export const ESIGN_STATUS_LABELS: Record<api.EsignEnvelopeStatus, string> = {
  IN_PROGRESS: "Out for signature",
  FINALIZING: "Finishing in Esign",
  COMPLETED: "Signed",
  VOIDED: "Voided",
  DECLINED: "Declined",
  EXPIRED: "Sign-by date passed",
};

export const ESIGN_STATUS_TONES: Record<api.EsignEnvelopeStatus, Tone> = {
  IN_PROGRESS: "blue",
  FINALIZING: "blue",
  COMPLETED: "green",
  VOIDED: "grey",
  DECLINED: "red",
  EXPIRED: "amber",
};

export const ESIGN_PARTY_LABELS: Record<api.EsignParty, string> = { holder: "Holder", company: "Company signatory" };

export const ESIGN_TASK_LABELS: Record<api.EsignSigner["status"], string> = { PENDING: "Waiting their turn", ACTIVE: "Their turn", SIGNED: "Signed" };

/**
 * A refused request in words: what Cap Table or Esign named (a 422's violations), else the error's own sentence, with
 * `unavailable` for Esign or Cap Table out of reach.
 */
export function esignProblemText(error: unknown, unavailable: string): string {
  const violations = error instanceof ApiRequestError ? (error.body?.error.violations ?? []) : [];
  return violations.length ? violations.map((violation) => violation.message).join(" ") : describeError(error, { unavailable });
}

/** The violation codes of a refused request (none for any other error). */
export function violationCodes(error: unknown): string[] {
  return error instanceof ApiRequestError ? (error.body?.error.violations ?? []).map((violation) => violation.code) : [];
}

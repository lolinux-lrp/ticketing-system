/**
 * @file src/lib/graph-webhook.ts
 * @description Pure validation helpers for Microsoft Graph change-notification webhooks.
 */

import crypto from "crypto";

/**
 * Extracts the `validationToken` query parameter sent by Microsoft Graph
 * during subscription creation/renewal handshake.
 */
export function extractValidationToken(urlOrSearchParams: string | URLSearchParams): string | null {
  const params =
    typeof urlOrSearchParams === "string"
      ? new URL(urlOrSearchParams).searchParams
      : urlOrSearchParams;
  const token = params.get("validationToken");
  return token && token.length > 0 ? token : null;
}

/**
 * Constant-time comparison for Microsoft Graph webhook `clientState`.
 */
export function verifyGraphClientState(
  received: string | null | undefined,
  expected: string | null | undefined
): boolean {
  if (!received || !expected) return false;
  const a = Buffer.from(received, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

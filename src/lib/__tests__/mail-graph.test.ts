import test from "node:test";
import assert from "node:assert/strict";
import { trimIncomingEmail } from "../email-trimmer";
import { extractValidationToken, verifyGraphClientState } from "../graph-webhook";

// Required by src/lib/email.ts module-level checks
process.env.APP_BASE_URL = process.env.APP_BASE_URL || "https://ticketflow.example.com";
process.env.DEFAULT_FROM_EMAIL = process.env.DEFAULT_FROM_EMAIL || "noreply@example.com";
process.env.MICROSOFT_MAILBOX_EMAIL = "support@example.com";

test("trimIncomingEmail strips current dashed and legacy plain reply delimiters", () => {
  const dashed = [
    "Thanks, that fixed the issue.",
    "",
    "--- Please reply above this line ---",
    "On Mon, Dec 21, 2026, agent@example.com wrote:",
    "Previous reply text",
  ].join("\n");
  assert.equal(trimIncomingEmail(dashed), "Thanks, that fixed the issue.");

  const legacy = [
    "Still seeing a 500 error.",
    "",
    "Please reply above this line",
    "Older thread content",
  ].join("\n");
  assert.equal(trimIncomingEmail(legacy), "Still seeing a 500 error.");
});

test("trimIncomingEmail strips Gmail/Apple and Outlook quote blocks and signatures", () => {
  const gmailReply = [
    "Can we reschedule to 3pm?",
    "",
    "On Mon, Dec 21, 2026 at 10:00 AM Support <support@example.com> wrote:",
    "> Original message",
  ].join("\n");
  assert.equal(trimIncomingEmail(gmailReply), "Can we reschedule to 3pm?");

  const outlookReply = [
    "Confirmed on our side.",
    "",
    "From: Support <support@example.com>",
    "Sent: Monday, December 21, 2026 10:00 AM",
    "To: client@acme.com",
    "Subject: Re: Ticket",
    "",
    "Original body",
  ].join("\n");
  assert.equal(trimIncomingEmail(outlookReply), "Confirmed on our side.");

  const withSig = ["Done!", "", "-- ", "Jane Doe", "Acme Corp"].join("\n");
  assert.equal(trimIncomingEmail(withSig), "Done!");
});

test("normalizeMessageId and sanitizeMessageId normalize angle brackets and strip CRLF", async () => {
  const { normalizeMessageId, sanitizeMessageId, constructThreadHeaders } = await import(
    "../email"
  );

  assert.equal(normalizeMessageId("<msg-123@example.com>"), "msg-123@example.com");
  assert.equal(normalizeMessageId("<<msg-123@example.com>>"), "msg-123@example.com");
  assert.equal(normalizeMessageId("  msg-123@example.com\r\n"), "msg-123@example.com");
  assert.equal(normalizeMessageId("<>"), undefined);
  assert.equal(normalizeMessageId(null), undefined);

  assert.equal(sanitizeMessageId("msg-123@example.com"), "<msg-123@example.com>");
  assert.equal(
    sanitizeMessageId("<msg-123@example.com>\r\nBcc: evil@x.com"),
    "<msg-123@example.com>Bcc: evil@x.com>"
  );

  const refs = Array.from({ length: 12 }, (_, i) => `<m${i}@example.com>`);
  const header = constructThreadHeaders([...refs, "<m0@example.com>"]);
  assert.equal(
    header,
    "<m0@example.com> <m1@example.com> <m2@example.com> <m3@example.com> <m4@example.com> <m7@example.com> <m8@example.com> <m9@example.com> <m10@example.com> <m11@example.com>"
  );
});

test("buildTicketRecipients keeps client in To and excludes client and mailbox from Cc", async () => {
  const { buildTicketRecipients } = await import("../email");

  const result = buildTicketRecipients(
    "Client@Acme.com",
    "agent@example.com",
    ["cc1@acme.com", "client@acme.com", "support@example.com"],
    ["cc1@acme.com", "cc2@acme.com"]
  );

  assert.equal(result.to, "Client@Acme.com");
  assert.deepEqual(result.cc, ["agent@example.com", "cc1@acme.com", "cc2@acme.com"]);
});

test("Graph webhook extractValidationToken and verifyGraphClientState", () => {
  assert.equal(
    extractValidationToken("https://example.com/api/webhooks/gmail?validationToken=abc%20123%2B%3D"),
    "abc 123+="
  );
  assert.equal(extractValidationToken("https://example.com/api/webhooks/gmail"), null);
  assert.equal(extractValidationToken(new URLSearchParams("validationToken=")), null);

  assert.equal(verifyGraphClientState("super-secret-state", "super-secret-state"), true);
  assert.equal(verifyGraphClientState("super-secret-state", "wrong-secret-state"), false);
  assert.equal(verifyGraphClientState("short", "longer-secret"), false);
  assert.equal(verifyGraphClientState(null, "super-secret-state"), false);
  assert.equal(verifyGraphClientState("super-secret-state", undefined), false);
});

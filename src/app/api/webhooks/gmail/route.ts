import { NextRequest, NextResponse, after } from "next/server";
import { GraphNotificationPayload } from "@/types/gmail";
import { processIncomingEmails } from "@/services/email-ingestion.service";
import { extractValidationToken, verifyGraphClientState } from "@/lib/graph-webhook";
import { prisma } from "@/lib/prisma";
import { getMailboxEmail } from "@/lib/microsoft-graph";

export async function POST(req: NextRequest) {
  try {
    // 1. Microsoft Graph subscription validation handshake
    const validationToken = extractValidationToken(req.nextUrl.searchParams);
    if (validationToken) {
      return new NextResponse(validationToken, {
        status: 200,
        headers: { "Content-Type": "text/plain" },
      });
    }

    // 2. Parse change notification payload
    const body = (await req.json()) as GraphNotificationPayload;
    const notifications = Array.isArray(body?.value) ? body.value : [];

    if (notifications.length === 0) {
      return new NextResponse("Bad Request: Missing notifications", { status: 400 });
    }

    // 3. Resolve expected clientState (env var or persisted MailSyncState)
    let expectedClientState = process.env.MICROSOFT_WEBHOOK_CLIENT_STATE?.trim() || null;
    if (!expectedClientState) {
      const mailboxEmail = getMailboxEmail();
      if (mailboxEmail) {
        const state = await prisma.mailSyncState.findUnique({
          where: { mailboxEmail },
          select: { clientState: true },
        });
        expectedClientState = state?.clientState || null;
      }
    }

    if (!expectedClientState) {
      return new NextResponse("Unauthorized", { status: 401 });
    }

    const validNotifications = notifications.filter((item) =>
      verifyGraphClientState(item.clientState, expectedClientState)
    );

    if (validNotifications.length === 0) {
      return new NextResponse("Unauthorized", { status: 401 });
    }

    const hintedMessageIds = validNotifications
      .map((item) => item.resourceData?.id)
      .filter((id): id is string => Boolean(id));

    // 4. Trigger delta sync asynchronously and return 202 immediately
    const runSync = () => {
      processIncomingEmails(hintedMessageIds).catch((err: unknown) => {
        console.error(
          "Webhook background processing error:",
          err instanceof Error ? err.message : "Unknown error"
        );
      });
    };

    if (typeof after === "function") {
      after(runSync);
    } else {
      void runSync();
    }

    return new NextResponse(null, { status: 202 });
  } catch (error: unknown) {
    console.error(
      "Webhook payload decoding error:",
      error instanceof Error ? error.message : "Unknown error"
    );
    return new NextResponse("Internal Server Error", { status: 500 });
  }
}

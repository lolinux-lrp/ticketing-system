/**
 * @file src/lib/graph-subscription.ts
 * @description Microsoft Graph mail webhook subscription lifecycle (create & renew).
 *
 * Graph mail subscriptions expire after at most 4,230 minutes (~2.93 days).
 * Call `ensureGraphSubscription()` on server startup and on a daily cron schedule
 * to renew or recreate the subscription and persist state in `MailSyncState`.
 */

import crypto from "crypto";
import { prisma } from "@/lib/prisma";
import { getGraphConfig, graphJson, GraphApiError } from "@/lib/microsoft-graph";

// Microsoft Graph caps mail message subscriptions at 4230 minutes (~70.5 hours).
// Use 4200 minutes (~70 hours) for safety margin against clock skew.
const MAX_MAIL_SUBSCRIPTION_MINUTES = 4200;

export interface SubscriptionResult {
  success: boolean;
  subscriptionId?: string;
  expiration?: string;
  error?: string;
}

interface GraphSubscriptionResponse {
  id?: string;
  expirationDateTime?: string;
  clientState?: string;
}

function getWebhookUrl(): string {
  if (process.env.MICROSOFT_WEBHOOK_URL) {
    return process.env.MICROSOFT_WEBHOOK_URL.trim();
  }
  const baseUrl = process.env.APP_BASE_URL;
  if (!baseUrl) {
    throw new Error(
      "Missing required environment variable: MICROSOFT_WEBHOOK_URL or APP_BASE_URL"
    );
  }
  return new URL("/api/webhooks/gmail", baseUrl).toString();
}

function getClientState(): string {
  const configured = process.env.MICROSOFT_WEBHOOK_CLIENT_STATE?.trim();
  if (configured) {
    if (configured.length > 128) {
      throw new Error("MICROSOFT_WEBHOOK_CLIENT_STATE must be 128 characters or fewer");
    }
    return configured;
  }
  return crypto.randomBytes(32).toString("hex");
}

function computeExpirationDateTime(): string {
  const expiresAt = new Date(Date.now() + MAX_MAIL_SUBSCRIPTION_MINUTES * 60 * 1000);
  return expiresAt.toISOString();
}

/**
 * Creates or renews the Microsoft Graph Inbox change-notification subscription
 * and persists `subscriptionId`, `clientState`, and `expirationDateTime` in `MailSyncState`.
 *
 * Never throws — all errors are returned with `success: false`.
 */
export async function ensureGraphSubscription(): Promise<SubscriptionResult> {
  try {
    const { mailboxEmail } = getGraphConfig();
    const notificationUrl = getWebhookUrl();
    const clientState = getClientState();
    const expirationDateTime = computeExpirationDateTime();

    const existing = await prisma.mailSyncState.findUnique({
      where: { mailboxEmail },
    });

    // Attempt in-place renewal when we have an existing subscriptionId and matching clientState
    if (
      existing?.subscriptionId &&
      (!existing.clientState || existing.clientState === clientState)
    ) {
      try {
        const renewed = await graphJson<GraphSubscriptionResponse>(
          `/subscriptions/${encodeURIComponent(existing.subscriptionId)}`,
          {
            method: "PATCH",
            body: JSON.stringify({ expirationDateTime }),
          }
        );

        const renewedExpiry = renewed?.expirationDateTime || expirationDateTime;
        const renewedId = renewed?.id || existing.subscriptionId;

        await prisma.mailSyncState.update({
          where: { mailboxEmail },
          data: {
            subscriptionId: renewedId,
            clientState,
            expirationDateTime: new Date(renewedExpiry),
          },
        });

        console.log(
          `[graph-subscription] Renewed subscription ${renewedId}, expires=${renewedExpiry}`
        );

        return {
          success: true,
          subscriptionId: renewedId,
          expiration: renewedExpiry,
        };
      } catch (renewErr: unknown) {
        if (renewErr instanceof GraphApiError && (renewErr.status === 404 || renewErr.status === 400)) {
          console.warn(
            `[graph-subscription] Existing subscription ${existing.subscriptionId} could not be renewed (${renewErr.status}); creating a new one.`
          );
        } else {
          throw renewErr;
        }
      }
    }

    // Create a fresh subscription
    const resource = `users/${encodeURIComponent(mailboxEmail)}/mailFolders('Inbox')/messages`;
    const created = await graphJson<GraphSubscriptionResponse>("/subscriptions", {
      method: "POST",
      body: JSON.stringify({
        changeType: "created",
        notificationUrl,
        resource,
        expirationDateTime,
        clientState,
      }),
    });

    if (!created?.id || !created?.expirationDateTime) {
      const msg = "Graph API returned a subscription response missing id or expirationDateTime";
      console.error("[graph-subscription]", msg, created);
      return { success: false, error: msg };
    }

    await prisma.mailSyncState.upsert({
      where: { mailboxEmail },
      update: {
        subscriptionId: created.id,
        clientState,
        expirationDateTime: new Date(created.expirationDateTime),
      },
      create: {
        mailboxEmail,
        subscriptionId: created.id,
        clientState,
        expirationDateTime: new Date(created.expirationDateTime),
      },
    });

    console.log(
      `[graph-subscription] Subscription created. id=${created.id}, expires=${created.expirationDateTime}`
    );

    return {
      success: true,
      subscriptionId: created.id,
      expiration: created.expirationDateTime,
    };
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Unknown error";
    console.error("[graph-subscription] Failed to ensure Graph subscription:", message);
    return { success: false, error: message };
  }
}

/**
 * @file src/instrumentation.ts
 * @description Next.js server startup hook.
 *
 * Next.js calls `register()` once when the server process initializes —
 * before it begins serving any requests. This is the correct place for
 * one-time startup work such as renewing the Microsoft Graph mail subscription.
 *
 * @see https://nextjs.org/docs/app/building-your-application/optimizing/instrumentation
 */

export async function register() {
  // Only run in the Node.js runtime (not the Edge runtime).
  if (process.env.NEXT_RUNTIME !== "nodejs") {
    return;
  }

  // Dynamically import to avoid bundling Node.js dependencies into the Edge runtime.
  const { ensureGraphSubscription } = await import("@/lib/graph-subscription");

  console.log("[startup] Registering Microsoft Graph mail subscription...");

  // Run asynchronously without awaiting so startup isn't blocked
  ensureGraphSubscription()
    .then((result) => {
      if (result.success) {
        let expirationStr = "unknown";
        if (result.expiration) {
          const date = new Date(result.expiration);
          if (!isNaN(date.getTime())) {
            expirationStr = date.toISOString();
          }
        }
        console.log(
          `[startup] Microsoft Graph subscription active (${result.subscriptionId}). Expires: ${expirationStr}`
        );
      } else {
        // Log the failure but do not throw — a failed subscription renewal
        // should not prevent the server from starting. The daily cron will
        // retry automatically.
        console.error(
          "[startup] Microsoft Graph subscription registration failed on startup:",
          result.error
        );
      }
    })
    .catch((err) => {
      console.error("[startup] Unhandled error registering Graph subscription:", err);
    });
}

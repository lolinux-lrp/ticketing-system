/**
 * @file src/lib/microsoft-graph.ts
 * @description Microsoft Graph API client using OAuth2 client-credentials flow
 * with in-memory access-token caching for app-only mailbox access.
 */

const GRAPH_BASE_URL = "https://graph.microsoft.com/v1.0";
const TOKEN_REFRESH_BUFFER_MS = 5 * 60 * 1000; // Refresh 5 minutes before expiry

interface CachedToken {
  accessToken: string;
  expiresAt: number;
}

let cachedToken: CachedToken | null = null;
let inflightTokenRequest: Promise<string> | null = null;

export interface GraphConfig {
  tenantId: string;
  clientId: string;
  clientSecret: string;
  mailboxEmail: string;
}

export function isGraphMailConfigured(): boolean {
  return Boolean(
    process.env.MICROSOFT_TENANT_ID &&
      process.env.MICROSOFT_CLIENT_ID &&
      process.env.MICROSOFT_CLIENT_SECRET &&
      process.env.MICROSOFT_MAILBOX_EMAIL
  );
}

export function getGraphConfig(): GraphConfig {
  const tenantId = process.env.MICROSOFT_TENANT_ID;
  const clientId = process.env.MICROSOFT_CLIENT_ID;
  const clientSecret = process.env.MICROSOFT_CLIENT_SECRET;
  const mailboxEmail = process.env.MICROSOFT_MAILBOX_EMAIL;

  if (!tenantId) {
    throw new Error("Missing required environment variable: MICROSOFT_TENANT_ID");
  }
  if (!clientId) {
    throw new Error("Missing required environment variable: MICROSOFT_CLIENT_ID");
  }
  if (!clientSecret) {
    throw new Error("Missing required environment variable: MICROSOFT_CLIENT_SECRET");
  }
  if (!mailboxEmail) {
    throw new Error("Missing required environment variable: MICROSOFT_MAILBOX_EMAIL");
  }

  return { tenantId, clientId, clientSecret, mailboxEmail };
}

export function getMailboxEmail(): string {
  return process.env.MICROSOFT_MAILBOX_EMAIL || process.env.DEFAULT_FROM_EMAIL || "";
}

/**
 * Acquires and caches an app-only Microsoft Graph access token using OAuth2
 * client credentials. Concurrent callers share a single in-flight request.
 */
export async function getGraphAccessToken(forceRefresh = false): Promise<string> {
  if (!forceRefresh && cachedToken && Date.now() < cachedToken.expiresAt - TOKEN_REFRESH_BUFFER_MS) {
    return cachedToken.accessToken;
  }

  if (!forceRefresh && inflightTokenRequest) {
    return inflightTokenRequest;
  }

  const { tenantId, clientId, clientSecret } = getGraphConfig();
  const tokenUrl = `https://login.microsoftonline.com/${encodeURIComponent(tenantId)}/oauth2/v2.0/token`;

  const body = new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
    scope: "https://graph.microsoft.com/.default",
    grant_type: "client_credentials",
  });

  inflightTokenRequest = (async () => {
    const res = await fetch(tokenUrl, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: body.toString(),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      throw new Error(
        `[microsoft-graph] Failed to acquire access token (${res.status}): ${errText.slice(0, 300)}`
      );
    }

    const data = (await res.json()) as { access_token?: string; expires_in?: number };
    if (!data.access_token) {
      throw new Error("[microsoft-graph] Token response did not contain access_token");
    }

    const expiresInSec = typeof data.expires_in === "number" ? data.expires_in : 3600;
    cachedToken = {
      accessToken: data.access_token,
      expiresAt: Date.now() + expiresInSec * 1000,
    };

    return data.access_token;
  })();

  try {
    return await inflightTokenRequest;
  } finally {
    inflightTokenRequest = null;
  }
}

/**
 * Clears the in-memory token cache (useful in tests or after 401 retry).
 */
export function clearGraphTokenCache(): void {
  cachedToken = null;
  inflightTokenRequest = null;
}

export class GraphApiError extends Error {
  status: number;
  body: string;

  constructor(status: number, body: string, message?: string) {
    super(message || `[microsoft-graph] Request failed (${status}): ${body.slice(0, 300)}`);
    this.name = "GraphApiError";
    this.status = status;
    this.body = body;
  }
}

/**
 * Executes an authenticated request against Microsoft Graph.
 * Accepts either a relative path (e.g. `/users/...`) or a full URL (e.g. `@odata.nextLink` / `@odata.deltaLink`).
 * Automatically retries once on 401 Unauthorized with a refreshed token.
 */
export async function graphRequest(
  pathOrUrl: string,
  init: RequestInit = {}
): Promise<Response> {
  const url = pathOrUrl.startsWith("http://") || pathOrUrl.startsWith("https://")
    ? pathOrUrl
    : `${GRAPH_BASE_URL}${pathOrUrl.startsWith("/") ? "" : "/"}${pathOrUrl}`;

  const run = async (forceRefresh: boolean) => {
    const token = await getGraphAccessToken(forceRefresh);
    const headers = new Headers(init.headers);
    headers.set("Authorization", `Bearer ${token}`);
    return fetch(url, { ...init, headers });
  };

  let res = await run(false);
  if (res.status === 401) {
    clearGraphTokenCache();
    res = await run(true);
  }

  return res;
}

export async function graphJson<T>(
  pathOrUrl: string,
  init: RequestInit = {}
): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  const res = await graphRequest(pathOrUrl, { ...init, headers });
  if (!res.ok) {
    const errBody = await res.text().catch(() => "");
    throw new GraphApiError(res.status, errBody);
  }
  if (res.status === 204 || res.status === 202) {
    return undefined as T;
  }
  return (await res.json()) as T;
}

/**
 * Sends a raw RFC 5322 MIME message via Microsoft Graph `/users/{mailbox}/sendMail`.
 * Sending MIME preserves `Message-ID`, `In-Reply-To`, `References`, `Cc`, and `Bcc`
 * headers that Graph's JSON sendMail endpoint restricts.
 */
export async function sendGraphMimeMail(rawMime: Buffer | string): Promise<void> {
  const { mailboxEmail } = getGraphConfig();
  const base64Mime = Buffer.isBuffer(rawMime)
    ? rawMime.toString("base64")
    : Buffer.from(rawMime, "utf-8").toString("base64");

  const res = await graphRequest(`/users/${encodeURIComponent(mailboxEmail)}/sendMail`, {
    method: "POST",
    headers: {
      "Content-Type": "text/plain",
    },
    body: base64Mime,
  });

  if (!res.ok) {
    const errBody = await res.text().catch(() => "");
    throw new GraphApiError(res.status, errBody);
  }
}

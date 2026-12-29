"use client";

import { useState, Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";

function SetPasswordForm() {
  const router = useRouter();
  const searchParams = useSearchParams();

  const urlEmail = searchParams.get("email") || "";
  const urlToken = searchParams.get("token") || "";
  const hasUrlToken = urlToken.trim().length > 0;

  const [email, setEmail] = useState(urlEmail);
  const [token, setToken] = useState(urlToken);
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setMessage("");

    const normalizedEmail = email.trim().toLowerCase();
    const trimmedToken = token.trim();

    if (!normalizedEmail || !trimmedToken) {
      setError("Please enter both your email address and invite token.");
      return;
    }

    if (password !== confirmPassword) {
      setError("Passwords do not match.");
      return;
    }

    setLoading(true);

    try {
      const res = await fetch("/api/auth/set-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: normalizedEmail,
          token: trimmedToken,
          password,
        }),
      });

      const data = (await res.json()) as { error?: string };

      if (!res.ok) {
        setError(data.error || "Something went wrong.");
        setLoading(false);
        return;
      }

      setMessage("Password set successfully! Redirecting to sign in...");
      setTimeout(() => {
        router.push("/login");
      }, 1500);
    } catch {
      setError("Something went wrong. Please try again.");
      setLoading(false);
    }
  }

  return (
    <div
      className="min-h-screen flex items-center justify-center p-4"
      style={{
        background:
          "radial-gradient(ellipse at 50% 0%, rgba(99,102,241,0.12) 0%, var(--surface-0) 70%)",
      }}
    >
      <div
        className="w-full max-w-sm"
        style={{
          background: "var(--surface-0)",
          border: "1px solid var(--border)",
          borderRadius: "20px",
          boxShadow: "0 20px 60px rgba(0,0,0,0.1), 0 4px 16px rgba(0,0,0,0.06)",
          overflow: "hidden",
        }}
      >
        <div
          className="px-8 pt-8 pb-6 text-center"
          style={{ borderBottom: "1px solid var(--border)" }}
        >
          <div
            className="w-10 h-10 rounded-xl flex items-center justify-center mx-auto mb-4"
            style={{ background: "var(--brand)" }}
          >
            <svg
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="white"
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <rect width="18" height="11" x="3" y="11" rx="2" ry="2" />
              <path d="M7 11V7a5 5 0 0 1 10 0v4" />
            </svg>
          </div>
          <h1
            className="text-xl font-bold tracking-tight"
            style={{ color: "var(--text-primary)" }}
          >
            Set your password
          </h1>
          <p className="text-sm mt-1" style={{ color: "var(--text-muted)" }}>
            Complete your invited TicketFlow account
          </p>
        </div>

        <form onSubmit={handleSubmit} className="px-8 py-6 space-y-4">
          {error && (
            <div
              className="px-3 py-2.5 rounded-lg text-sm"
              style={{
                background: "rgba(239,68,68,0.08)",
                color: "#ef4444",
                border: "1px solid rgba(239,68,68,0.2)",
              }}
            >
              {error}
            </div>
          )}

          {message && (
            <div
              className="px-3 py-2.5 rounded-lg text-sm"
              style={{
                background: "rgba(16,185,129,0.1)",
                color: "#10b981",
                border: "1px solid rgba(16,185,129,0.25)",
              }}
            >
              {message}
            </div>
          )}

          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="set-pw-email"
              className="text-xs font-semibold uppercase tracking-wider"
              style={{ color: "var(--text-muted)" }}
            >
              Email address
            </label>
            <input
              id="set-pw-email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              readOnly={Boolean(urlEmail && hasUrlToken)}
              disabled={Boolean(message)}
              className="input-base"
              placeholder="you@company.com"
              autoComplete="email"
              style={
                urlEmail && hasUrlToken
                  ? { opacity: 0.75, cursor: "not-allowed" }
                  : undefined
              }
            />
          </div>

          {!hasUrlToken && (
            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="set-pw-token"
                className="text-xs font-semibold uppercase tracking-wider"
                style={{ color: "var(--text-muted)" }}
              >
                Invite token
              </label>
              <input
                id="set-pw-token"
                type="text"
                value={token}
                onChange={(e) => setToken(e.target.value)}
                required
                disabled={Boolean(message)}
                className="input-base"
                placeholder="Paste token from your invite link"
                autoComplete="off"
              />
            </div>
          )}

          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="set-pw-new"
              className="text-xs font-semibold uppercase tracking-wider"
              style={{ color: "var(--text-muted)" }}
            >
              New password
            </label>
            <input
              id="set-pw-new"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              minLength={6}
              disabled={Boolean(message)}
              className="input-base"
              placeholder="Min. 6 characters"
              autoComplete="new-password"
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="set-pw-confirm"
              className="text-xs font-semibold uppercase tracking-wider"
              style={{ color: "var(--text-muted)" }}
            >
              Confirm password
            </label>
            <input
              id="set-pw-confirm"
              type="password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              required
              minLength={6}
              disabled={Boolean(message)}
              className="input-base"
              placeholder="Re-enter password"
              autoComplete="new-password"
            />
          </div>

          <button
            type="submit"
            disabled={loading || Boolean(message)}
            className="w-full py-2.5 rounded-lg text-sm font-semibold text-white transition-all active:scale-95 disabled:opacity-50 mt-2"
            style={{ background: "var(--brand)" }}
          >
            {loading ? (
              <span className="flex items-center justify-center gap-2">
                <span className="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                Saving...
              </span>
            ) : (
              "Set Password"
            )}
          </button>

          <p className="text-xs text-center pt-1" style={{ color: "var(--text-muted)" }}>
            Already set your password?{" "}
            <Link href="/login" style={{ color: "var(--brand)", fontWeight: 500 }}>
              Sign in
            </Link>
          </p>
        </form>
      </div>
    </div>
  );
}

export default function SetPasswordPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center p-4">
          Loading...
        </div>
      }
    >
      <SetPasswordForm />
    </Suspense>
  );
}

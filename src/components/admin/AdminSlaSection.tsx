"use client";

import { useState, useMemo } from "react";
import Link from "next/link";
import { useSession } from "next-auth/react";
import {
  useGetStandardUsersQuery,
  useInviteUserMutation,
  useDeactivateUserMutation,
} from "@/store/usersApi";
import { useGetProjectsQuery } from "@/store/projectsApi";
import type { TicketUser, Project } from "@/types";

interface SlaDurationsDraft {
  p1Hours: string;
  p2Hours: string;
  p3Hours: string;
  p4Hours: string;
  l2DelayHours: string;
  execEscalationEmails: string;
  slaExcludedEmails: string;
}

// Exact values enforced by src/app/api/cron/check-sla/route.ts
const BACKEND_SLA_DEFAULTS: SlaDurationsDraft = {
  p1Hours: "1",
  p2Hours: "2",
  p3Hours: "4",
  p4Hours: "4",
  l2DelayHours: "2",
  execEscalationEmails: "",
  slaExcludedEmails: "",
};

const DRAFT_STORAGE_KEY = "sundial.admin.slaDraft";
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function loadInitialDraft(): SlaDurationsDraft {
  if (typeof window === "undefined") return BACKEND_SLA_DEFAULTS;
  try {
    const raw = window.localStorage.getItem(DRAFT_STORAGE_KEY);
    if (!raw) return BACKEND_SLA_DEFAULTS;
    const parsed = JSON.parse(raw) as Partial<SlaDurationsDraft>;
    return {
      p1Hours: parsed.p1Hours ?? BACKEND_SLA_DEFAULTS.p1Hours,
      p2Hours: parsed.p2Hours ?? BACKEND_SLA_DEFAULTS.p2Hours,
      p3Hours: parsed.p3Hours ?? BACKEND_SLA_DEFAULTS.p3Hours,
      p4Hours: parsed.p4Hours ?? BACKEND_SLA_DEFAULTS.p4Hours,
      l2DelayHours: parsed.l2DelayHours ?? BACKEND_SLA_DEFAULTS.l2DelayHours,
      execEscalationEmails: parsed.execEscalationEmails ?? "",
      slaExcludedEmails: parsed.slaExcludedEmails ?? "",
    };
  } catch {
    return BACKEND_SLA_DEFAULTS;
  }
}

function parseEmailList(raw: string): { valid: string[]; invalid: string[] } {
  const parts = raw
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  const valid: string[] = [];
  const invalid: string[] = [];
  for (const addr of Array.from(new Set(parts))) {
    if (EMAIL_REGEX.test(addr)) {
      valid.push(addr);
    } else {
      invalid.push(addr);
    }
  }
  return { valid, invalid };
}

export function AdminSlaSection() {
  const { data: session } = useSession();
  const currentUserId = (session?.user as { id?: string } | undefined)?.id;

  // Existing backend endpoints
  const { data: activeUsers, isLoading: isUsersLoading } = useGetStandardUsersQuery({
    status: "active",
  });
  const { data: projectsData, isLoading: isProjectsLoading } = useGetProjectsQuery();
  const [inviteUser, { isLoading: isInvitingAdmin }] = useInviteUserMutation();
  const [deactivateUser] = useDeactivateUserMutation();

  const [draft, setDraft] = useState<SlaDurationsDraft>(() => loadInitialDraft());
  const [durationNotice, setDurationNotice] = useState<{
    type: "info" | "error";
    text: string;
  } | null>(null);

  const [newL1Name, setNewL1Name] = useState("");
  const [newL1Email, setNewL1Email] = useState("");
  const [l1Message, setL1Message] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  const [envNotice, setEnvNotice] = useState<{
    type: "info" | "error";
    text: string;
  } | null>(null);

  const l1Admins = useMemo<TicketUser[]>(() => {
    return (activeUsers ?? []).filter((u) => u.role === "ADMIN");
  }, [activeUsers]);

  const [mountedAt] = useState<number>(() => Date.now());

  const contractStats = useMemo(() => {
    const list: Project[] = projectsData?.data ?? [];
    let activeWithEnd = 0;
    let expired = 0;
    for (const p of list) {
      if (p.contractEnd) {
        if (new Date(p.contractEnd).getTime() < mountedAt) {
          expired += 1;
        } else {
          activeWithEnd += 1;
        }
      }
    }
    return { total: list.length, activeWithEnd, expired };
  }, [projectsData, mountedAt]);

  function handleDurationSave(e: React.FormEvent) {
    e.preventDefault();
    const values = [
      Number(draft.p1Hours),
      Number(draft.p2Hours),
      Number(draft.p3Hours),
      Number(draft.p4Hours),
      Number(draft.l2DelayHours),
    ];

    if (values.some((v) => !Number.isFinite(v) || v <= 0)) {
      setDurationNotice({
        type: "error",
        text: "All SLA durations must be positive numbers (hours).",
      });
      return;
    }

    try {
      window.localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(draft));
    } catch {
      // Ignore storage quota errors
    }

    setDurationNotice({
      type: "info",
      text: "Saved locally as draft. Note: /api/cron/check-sla has no database model or write API yet and continues enforcing hardcoded server thresholds (P1: 1h, P2: 2h, P3: 4h, P4: 4h, L2: +2h).",
    });
  }

  function handleDurationReset() {
    const reset: SlaDurationsDraft = {
      ...draft,
      p1Hours: BACKEND_SLA_DEFAULTS.p1Hours,
      p2Hours: BACKEND_SLA_DEFAULTS.p2Hours,
      p3Hours: BACKEND_SLA_DEFAULTS.p3Hours,
      p4Hours: BACKEND_SLA_DEFAULTS.p4Hours,
      l2DelayHours: BACKEND_SLA_DEFAULTS.l2DelayHours,
    };
    setDraft(reset);
    try {
      window.localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(reset));
    } catch {
      // Ignore storage errors
    }
    setDurationNotice({
      type: "info",
      text: "Reset priority thresholds to active server defaults (P1: 1h, P2: 2h, P3: 4h, P4: 4h, L2: +2h).",
    });
  }

  async function handleAddL1Recipient(e: React.FormEvent) {
    e.preventDefault();
    setL1Message(null);
    try {
      const res = await inviteUser({
        name: newL1Name.trim(),
        email: newL1Email.trim().toLowerCase(),
        role: "ADMIN",
      }).unwrap();
      const msg =
        (res as { message?: string }).message ??
        "Admin invite sent. Active ADMIN users automatically receive Level 1 SLA breach alerts.";
      setL1Message({ type: "success", text: msg });
      setNewL1Name("");
      setNewL1Email("");
    } catch (err: unknown) {
      const errorText =
        (err as { data?: { error?: string } })?.data?.error ||
        "Failed to add Level 1 Admin recipient.";
      setL1Message({ type: "error", text: errorText });
    }
  }

  async function handleRemoveL1Recipient(user: TicketUser) {
    setL1Message(null);
    if (
      !window.confirm(
        `Deactivate ${user.email || user.name}? They will lose Admin access and stop receiving Level 1 SLA alerts.`
      )
    ) {
      return;
    }
    try {
      await deactivateUser(user.id).unwrap();
      setL1Message({
        type: "success",
        text: `Removed ${user.email || user.name} from active Level 1 SLA recipients.`,
      });
    } catch (err: unknown) {
      const errorText =
        (err as { data?: { error?: string } })?.data?.error ||
        "Failed to deactivate Admin recipient.";
      setL1Message({ type: "error", text: errorText });
    }
  }

  async function handleSaveEnvRecipients(e: React.FormEvent) {
    e.preventDefault();
    setEnvNotice(null);

    const execParsed = parseEmailList(draft.execEscalationEmails);
    const excludedParsed = parseEmailList(draft.slaExcludedEmails);
    const badEmails = [...execParsed.invalid, ...excludedParsed.invalid];

    if (badEmails.length > 0) {
      setEnvNotice({
        type: "error",
        text: `Invalid email address format: ${badEmails.join(", ")}`,
      });
      return;
    }

    const normalizedDraft: SlaDurationsDraft = {
      ...draft,
      execEscalationEmails: execParsed.valid.join(", "),
      slaExcludedEmails: excludedParsed.valid.join(", "),
    };
    setDraft(normalizedDraft);

    try {
      window.localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(normalizedDraft));
    } catch {
      // Ignore storage errors
    }

    const envSnippet = [
      `EXEC_ESCALATION_EMAIL="${execParsed.valid.join(",")}"`,
      `SLA_EXCLUDED_EMAILS="${excludedParsed.valid.join(",")}"`,
    ].join("\n");

    let copied = false;
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      try {
        await navigator.clipboard.writeText(envSnippet);
        copied = true;
      } catch {
        copied = false;
      }
    }

    setEnvNotice({
      type: "info",
      text: copied
        ? "Validated and copied .env lines to clipboard (saved locally). Server runtime reads EXEC_ESCALATION_EMAIL and SLA_EXCLUDED_EMAILS from server environment variables; no write API exists yet."
        : "Validated and saved locally. Server runtime reads EXEC_ESCALATION_EMAIL and SLA_EXCLUDED_EMAILS from server environment variables; update your server .env to apply changes.",
    });
  }

  return (
    <section className="flex flex-col gap-6">
      <div>
        <h2 className="text-lg font-bold" style={{ color: "var(--text-primary)" }}>
          SLA Configuration & Escalation Routing
        </h2>
        <p className="text-sm mt-0.5" style={{ color: "var(--text-muted)" }}>
          Review response-time thresholds and manage Level 1 and Level 2 SLA breach recipients.
        </p>
      </div>

      {/* Backend capability banner */}
      <div
        className="rounded-xl px-4 py-3 text-xs leading-relaxed"
        style={{
          background: "var(--surface-2)",
          border: "1px solid var(--border)",
          color: "var(--text-secondary)",
        }}
      >
        <strong style={{ color: "var(--text-primary)" }}>Backend persistence status:</strong>{" "}
        Level 1 escalation recipients are live-synced with active{" "}
        <code className="px-1 py-0.5 rounded" style={{ background: "var(--surface-0)" }}>
          ADMIN
        </code>{" "}
        users in PostgreSQL, and project SLA expiry dates are live-synced via{" "}
        <Link href="/admin/projects" className="underline font-semibold" style={{ color: "var(--brand)" }}>
          Project Management
        </Link>
        . Priority hour thresholds and Level 2 executive addresses (
        <code className="px-1 py-0.5 rounded" style={{ background: "var(--surface-0)" }}>
          EXEC_ESCALATION_EMAIL
        </code>
        ,{" "}
        <code className="px-1 py-0.5 rounded" style={{ background: "var(--surface-0)" }}>
          SLA_EXCLUDED_EMAILS
        </code>
        ) have no database table or API endpoint yet — edits below save as a local draft and generate ready-to-paste{" "}
        <code className="px-1 py-0.5 rounded" style={{ background: "var(--surface-0)" }}>
          .env
        </code>{" "}
        values.
      </div>

      {/* Card 1: SLA Priority Durations */}
      <div
        className="rounded-2xl p-6"
        style={{ background: "var(--surface-1)", border: "1px solid var(--border)" }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
          <div>
            <h3 className="text-sm font-semibold" style={{ color: "var(--text-primary)" }}>
              Priority Response Thresholds (Hours)
            </h3>
            <p className="text-xs mt-0.5" style={{ color: "var(--text-muted)" }}>
              Evaluated every 10 minutes by <code className="font-mono">/api/cron/check-sla</code> on open tickets.
            </p>
          </div>
          <span
            className="text-[11px] font-semibold px-2.5 py-1 rounded-full"
            style={{
              background: "var(--surface-2)",
              color: "var(--text-secondary)",
              border: "1px solid var(--border)",
            }}
          >
            Server Constants (Draft Only)
          </span>
        </div>

        {durationNotice && (
          <div
            className="mb-4 px-3 py-2.5 rounded-lg text-xs font-medium"
            style={
              durationNotice.type === "error"
                ? {
                    background: "rgba(239,68,68,0.08)",
                    color: "#ef4444",
                    border: "1px solid rgba(239,68,68,0.2)",
                  }
                : {
                    background: "rgba(99,102,241,0.1)",
                    color: "var(--text-primary)",
                    border: "1px solid rgba(99,102,241,0.25)",
                  }
            }
          >
            {durationNotice.text}
          </div>
        )}

        <form onSubmit={handleDurationSave} className="flex flex-col gap-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="sla-p1"
                className="text-xs font-semibold uppercase tracking-wider"
                style={{ color: "var(--text-muted)" }}
              >
                P1 (Critical)
              </label>
              <input
                id="sla-p1"
                type="number"
                step="0.5"
                min="0.5"
                value={draft.p1Hours}
                onChange={(e) => setDraft({ ...draft, p1Hours: e.target.value })}
                className="input-base"
              />
              <span className="text-[11px]" style={{ color: "var(--text-muted)" }}>
                Active server value: 1h
              </span>
            </div>

            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="sla-p2"
                className="text-xs font-semibold uppercase tracking-wider"
                style={{ color: "var(--text-muted)" }}
              >
                P2 (High)
              </label>
              <input
                id="sla-p2"
                type="number"
                step="0.5"
                min="0.5"
                value={draft.p2Hours}
                onChange={(e) => setDraft({ ...draft, p2Hours: e.target.value })}
                className="input-base"
              />
              <span className="text-[11px]" style={{ color: "var(--text-muted)" }}>
                Active server value: 2h
              </span>
            </div>

            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="sla-p3"
                className="text-xs font-semibold uppercase tracking-wider"
                style={{ color: "var(--text-muted)" }}
              >
                P3 (Medium)
              </label>
              <input
                id="sla-p3"
                type="number"
                step="0.5"
                min="0.5"
                value={draft.p3Hours}
                onChange={(e) => setDraft({ ...draft, p3Hours: e.target.value })}
                className="input-base"
              />
              <span className="text-[11px]" style={{ color: "var(--text-muted)" }}>
                Active server value: 4h
              </span>
            </div>

            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="sla-p4"
                className="text-xs font-semibold uppercase tracking-wider"
                style={{ color: "var(--text-muted)" }}
              >
                P4 (Low)
              </label>
              <input
                id="sla-p4"
                type="number"
                step="0.5"
                min="0.5"
                value={draft.p4Hours}
                onChange={(e) => setDraft({ ...draft, p4Hours: e.target.value })}
                className="input-base"
              />
              <span className="text-[11px]" style={{ color: "var(--text-muted)" }}>
                Active server value: 4h
              </span>
            </div>

            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="sla-l2-delay"
                className="text-xs font-semibold uppercase tracking-wider"
                style={{ color: "var(--text-muted)" }}
              >
                L2 Delay (Post-L1)
              </label>
              <input
                id="sla-l2-delay"
                type="number"
                step="0.5"
                min="0.5"
                value={draft.l2DelayHours}
                onChange={(e) => setDraft({ ...draft, l2DelayHours: e.target.value })}
                className="input-base"
              />
              <span className="text-[11px]" style={{ color: "var(--text-muted)" }}>
                Active server value: +2h
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 pt-1">
            <button
              type="submit"
              className="px-4 py-2 rounded-xl text-xs font-semibold text-white transition-all active:scale-95"
              style={{ background: "var(--brand)" }}
            >
              Save Threshold Draft
            </button>
            <button
              type="button"
              onClick={handleDurationReset}
              className="px-4 py-2 rounded-xl text-xs font-semibold transition-colors"
              style={{
                background: "var(--surface-2)",
                color: "var(--text-secondary)",
                border: "1px solid var(--border)",
              }}
            >
              Reset to Server Defaults
            </button>
          </div>
        </form>
      </div>

      {/* Card 2: Level 1 Escalation Recipients (Live DB-backed) */}
      <div
        className="rounded-2xl p-6"
        style={{ background: "var(--surface-1)", border: "1px solid var(--border)" }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
          <div>
            <h3 className="text-sm font-semibold" style={{ color: "var(--text-primary)" }}>
              Level 1 Escalation Recipients (Active Admins)
            </h3>
            <p className="text-xs mt-0.5" style={{ color: "var(--text-muted)" }}>
              All active <code className="font-mono">ADMIN</code> accounts receive Level 1 SLA breach alerts (minus{" "}
              <code className="font-mono">SLA_EXCLUDED_EMAILS</code>).
            </p>
          </div>
          <span
            className="text-[11px] font-semibold px-2.5 py-1 rounded-full"
            style={{
              background: "rgba(34,197,94,0.12)",
              color: "#4ade80",
              border: "1px solid rgba(34,197,94,0.25)",
            }}
          >
            Live Database Sync
          </span>
        </div>

        {l1Message && (
          <div
            className="mb-4 px-3 py-2.5 rounded-lg text-xs font-medium"
            style={
              l1Message.type === "success"
                ? {
                    background: "rgba(34,197,94,0.08)",
                    color: "#22c55e",
                    border: "1px solid rgba(34,197,94,0.2)",
                  }
                : {
                    background: "rgba(239,68,68,0.08)",
                    color: "#ef4444",
                    border: "1px solid rgba(239,68,68,0.2)",
                  }
            }
          >
            {l1Message.text}
          </div>
        )}

        <div className="mb-5">
          {isUsersLoading ? (
            <p className="text-xs" style={{ color: "var(--text-muted)" }}>
              Loading Level 1 recipients...
            </p>
          ) : l1Admins.length === 0 ? (
            <p className="text-xs" style={{ color: "var(--text-muted)" }}>
              No active Admin recipients found.
            </p>
          ) : (
            <div className="flex flex-col divide-y" style={{ borderColor: "var(--border)" }}>
              {l1Admins.map((admin) => (
                <div
                  key={admin.id}
                  className="py-2.5 flex items-center justify-between gap-3 text-sm"
                >
                  <div className="min-w-0">
                    <p
                      className="font-medium truncate"
                      style={{ color: "var(--text-primary)" }}
                    >
                      {admin.name || "Admin"}
                    </p>
                    <p
                      className="text-xs truncate"
                      style={{ color: "var(--text-secondary)" }}
                    >
                      {admin.email}
                    </p>
                  </div>
                  {currentUserId === admin.id ? (
                    <span className="text-xs shrink-0" style={{ color: "var(--text-muted)" }}>
                      Current Admin
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => handleRemoveL1Recipient(admin)}
                      className="px-3 py-1 rounded-md text-xs font-semibold text-white shrink-0 transition-opacity hover:opacity-90"
                      style={{ background: "#ef4444" }}
                    >
                      Deactivate
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        <form
          onSubmit={handleAddL1Recipient}
          className="pt-4 grid grid-cols-1 sm:grid-cols-3 gap-3 items-end"
          style={{ borderTop: "1px solid var(--border)" }}
        >
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="l1-admin-name"
              className="text-xs font-semibold uppercase tracking-wider"
              style={{ color: "var(--text-muted)" }}
            >
              Admin Name
            </label>
            <input
              id="l1-admin-name"
              type="text"
              required
              minLength={2}
              value={newL1Name}
              onChange={(e) => setNewL1Name(e.target.value)}
              placeholder="Alex Morgan"
              className="input-base"
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="l1-admin-email"
              className="text-xs font-semibold uppercase tracking-wider"
              style={{ color: "var(--text-muted)" }}
            >
              Admin Email
            </label>
            <input
              id="l1-admin-email"
              type="email"
              required
              value={newL1Email}
              onChange={(e) => setNewL1Email(e.target.value)}
              placeholder="alex@company.com"
              className="input-base"
            />
          </div>

          <button
            type="submit"
            disabled={isInvitingAdmin}
            className="py-2.5 px-4 rounded-xl text-xs font-semibold text-white transition-all active:scale-95 disabled:opacity-50"
            style={{ background: "var(--brand)" }}
          >
            {isInvitingAdmin ? "Adding..." : "Add / Promote L1 Admin"}
          </button>
        </form>
      </div>

      {/* Card 3: Level 2 Executive Escalation & L1 Exclusions (Env-configured) */}
      <div
        className="rounded-2xl p-6"
        style={{ background: "var(--surface-1)", border: "1px solid var(--border)" }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
          <div>
            <h3 className="text-sm font-semibold" style={{ color: "var(--text-primary)" }}>
              Level 2 Executive Recipients & Level 1 Exclusions
            </h3>
            <p className="text-xs mt-0.5" style={{ color: "var(--text-muted)" }}>
              Controlled by server environment variables{" "}
              <code className="font-mono">EXEC_ESCALATION_EMAIL</code> and{" "}
              <code className="font-mono">SLA_EXCLUDED_EMAILS</code>.
            </p>
          </div>
          <span
            className="text-[11px] font-semibold px-2.5 py-1 rounded-full"
            style={{
              background: "var(--surface-2)",
              color: "var(--text-secondary)",
              border: "1px solid var(--border)",
            }}
          >
            Server Env Only (No Read/Write API)
          </span>
        </div>

        {envNotice && (
          <div
            className="mb-4 px-3 py-2.5 rounded-lg text-xs font-medium"
            style={
              envNotice.type === "error"
                ? {
                    background: "rgba(239,68,68,0.08)",
                    color: "#ef4444",
                    border: "1px solid rgba(239,68,68,0.2)",
                  }
                : {
                    background: "rgba(99,102,241,0.1)",
                    color: "var(--text-primary)",
                    border: "1px solid rgba(99,102,241,0.25)",
                  }
            }
          >
            {envNotice.text}
          </div>
        )}

        <form onSubmit={handleSaveEnvRecipients} className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="sla-l2-emails"
              className="text-xs font-semibold uppercase tracking-wider"
              style={{ color: "var(--text-muted)" }}
            >
              Level 2 Executive Escalation Emails (comma-separated)
            </label>
            <input
              id="sla-l2-emails"
              type="text"
              value={draft.execEscalationEmails}
              onChange={(e) =>
                setDraft({ ...draft, execEscalationEmails: e.target.value })
              }
              placeholder="vp-eng@company.com, cto@company.com"
              className="input-base"
            />
            <span className="text-[11px]" style={{ color: "var(--text-muted)" }}>
              Maps to <code className="font-mono">EXEC_ESCALATION_EMAIL</code>. Receives alerts when a ticket remains unresolved 2+ hours after Level 1 escalation.
            </span>
          </div>

          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="sla-excluded-emails"
              className="text-xs font-semibold uppercase tracking-wider"
              style={{ color: "var(--text-muted)" }}
            >
              Level 1 Excluded Admin Emails (comma-separated)
            </label>
            <input
              id="sla-excluded-emails"
              type="text"
              value={draft.slaExcludedEmails}
              onChange={(e) =>
                setDraft({ ...draft, slaExcludedEmails: e.target.value })
              }
              placeholder="service-admin@company.com"
              className="input-base"
            />
            <span className="text-[11px]" style={{ color: "var(--text-muted)" }}>
              Maps to <code className="font-mono">SLA_EXCLUDED_EMAILS</code>. Excludes specific Admin accounts from Level 1 warning emails.
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-3 pt-1">
            <button
              type="submit"
              className="px-4 py-2 rounded-xl text-xs font-semibold text-white transition-all active:scale-95"
              style={{ background: "var(--brand)" }}
            >
              Validate & Copy .env Config
            </button>
          </div>
        </form>
      </div>

      {/* Card 4: Project SLA Contracts summary */}
      <div
        className="rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
        style={{ background: "var(--surface-1)", border: "1px solid var(--border)" }}
      >
        <div>
          <h3 className="text-sm font-semibold" style={{ color: "var(--text-primary)" }}>
            Project SLA Contract Windows
          </h3>
          <p className="text-xs mt-0.5" style={{ color: "var(--text-muted)" }}>
            {isProjectsLoading
              ? "Loading project contracts..."
              : `${contractStats.total} total projects — ${contractStats.activeWithEnd} active end-dated contracts, ${contractStats.expired} expired.`}
          </p>
        </div>
        <Link
          href="/admin/projects"
          className="px-4 py-2 rounded-xl text-xs font-semibold shrink-0 text-center transition-colors"
          style={{
            background: "var(--surface-2)",
            color: "var(--text-primary)",
            border: "1px solid var(--border)",
          }}
        >
          Manage Project Contracts
        </Link>
      </div>
    </section>
  );
}

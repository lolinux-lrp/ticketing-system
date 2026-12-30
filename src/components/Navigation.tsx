"use client";

import Link from "next/link";
import Image from "next/image";
import { usePathname } from "next/navigation";
import { useSession, signOut } from "next-auth/react";
import { BarChart } from "lucide-react";

function IconDashboard() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect width="7" height="7" x="3" y="3" rx="1"/><rect width="7" height="7" x="14" y="3" rx="1"/><rect width="7" height="7" x="14" y="14" rx="1"/><rect width="7" height="7" x="3" y="14" rx="1"/>
    </svg>
  );
}
function IconCalendar() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect width="18" height="18" x="3" y="4" rx="2" ry="2"/><line x1="16" x2="16" y1="2" y2="6"/><line x1="8" x2="8" y1="2" y2="6"/><line x1="3" x2="21" y1="10" y2="10"/>
    </svg>
  );
}
function IconAdmin() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>
    </svg>
  );
}
function IconAccount() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="8" r="4"/>
      <path d="M4 20c0-4 3.6-7 8-7s8 3 8 7"/>
    </svg>
  );
}
function IconSignOut() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/>
    </svg>
  );
}

function getInitials(name: string) {
  return name
    .split(" ")
    .map((n) => n[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();
}

const AVATAR_COLORS: Record<string, string> = {
  ADMIN: "#6366f1",
  USER: "#0ea5e9",
  CUSTOMER: "#10b981",
};

interface NavItemProps {
  href: string;
  label: string;
  icon: React.ReactNode;
  isActive: boolean;
}
function NavItem({ href, label, icon, isActive }: NavItemProps) {
  return (
    <Link href={href} className={`nav-item ${isActive ? "active" : ""}`}>
      <span className="shrink-0">{icon}</span>
      {label}
    </Link>
  );
}

export function Sidebar() {
  const { data: session } = useSession();
  const pathname = usePathname();

  if (!session?.user) return null;

  const { name = "", email = "", role = "" } = session.user as {
    name?: string;
    email?: string;
    role?: string;
  };
  const initials = getInitials(name || email || "U");
  const avatarBg = AVATAR_COLORS[role] ?? "#6366f1";

  return (
    <nav className="flex flex-col h-full" style={{ userSelect: "none" }}>
      <Link
        href="/dashboard"
        className="flex items-center gap-2.5 px-4 py-3 shrink-0"
        style={{ height: "var(--topbar-height)", borderBottom: "1px solid var(--sidebar-border)" }}
      >
        <div className="w-8 h-8 rounded-lg bg-white p-0.5 flex items-center justify-center shrink-0 shadow-sm ring-1 ring-white/15">
          <Image
            src="/sundial_logo.png"
            alt="SunDial logo"
            width={32}
            height={32}
            priority
            className="w-full h-full object-contain"
          />
        </div>
        <span
          className="text-xl font-extrabold tracking-tight leading-none"
          style={{ color: "var(--text-primary)" }}
        >
          SunDial
        </span>
      </Link>

      <div className="flex flex-col gap-0.5 p-2 flex-1">
        <p
          className="px-2 pt-3 pb-1.5 text-[10px] font-semibold uppercase tracking-widest"
          style={{ color: "var(--text-muted)" }}
        >
          Workspace
        </p>

        <NavItem
          href="/dashboard"
          label="Dashboard"
          icon={<IconDashboard />}
          isActive={pathname === "/dashboard"}
        />

        <NavItem
          href="/insights"
          label="Insights"
          icon={<BarChart size={16} strokeWidth={2} />}
          isActive={pathname.startsWith("/insights")}
        />

        <NavItem
          href="/schedule"
          label="Schedule"
          icon={<IconCalendar />}
          isActive={pathname === "/schedule"}
        />

        {role === "ADMIN" && (
          <>
            <p
              className="px-2 pt-4 pb-1.5 text-[10px] font-semibold uppercase tracking-widest"
              style={{ color: "var(--text-muted)" }}
            >
              Admin
            </p>
            <NavItem
              href="/admin"
              label="User Management"
              icon={<IconAdmin />}
              isActive={pathname === "/admin"}
            />
            <NavItem
              href="/admin/projects"
              label="Project Management"
              icon={
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/>
                </svg>
              }
              isActive={pathname === "/admin/projects"}
            />
            <NavItem
              href="/admin/sla"
              label="SLA Settings"
              icon={
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="12" cy="12" r="10" />
                  <polyline points="12 6 12 12 16 14" />
                </svg>
              }
              isActive={pathname === "/admin/sla"}
            />
          </>
        )}

        <p
          className="px-2 pt-4 pb-1.5 text-[10px] font-semibold uppercase tracking-widest"
          style={{ color: "var(--text-muted)" }}
        >
          Account
        </p>
        <NavItem
          href="/account"
          label="Account Settings"
          icon={<IconAccount />}
          isActive={pathname === "/account"}
        />
      </div>

      <div
        className="p-3 shrink-0"
        style={{ borderTop: "1px solid var(--sidebar-border)" }}
      >
        <Link href="/account" className="flex items-center gap-2.5 p-2 rounded-lg transition-colors" style={{ background: "var(--surface-2)" }}
          onMouseEnter={(e) => (e.currentTarget.style.background = "var(--surface-1)")}
          onMouseLeave={(e) => (e.currentTarget.style.background = "var(--surface-2))")}>
          <div
            className="avatar w-7 h-7 text-white shrink-0"
            style={{ background: avatarBg, fontSize: "10px" }}
          >
            {initials}
          </div>

          <div className="flex-1 min-w-0">
            <p
              className="text-xs font-semibold truncate leading-tight"
              style={{ color: "var(--text-primary)" }}
            >
              {name || "User"}
            </p>
            <p
              className="text-[10px] truncate leading-tight mt-0.5"
              style={{ color: "var(--text-muted)" }}
            >
              {email}
            </p>
          </div>

          <button
            onClick={(e) => { e.preventDefault(); signOut({ callbackUrl: "/login" }); }}
            title="Sign out"
            className="shrink-0 p-1 rounded-md transition-colors"
            style={{ color: "var(--text-muted)" }}
            onMouseEnter={(e) => {
              (e.currentTarget as HTMLElement).style.color = "var(--text-primary)";
              (e.currentTarget as HTMLElement).style.background = "var(--surface-0)";
            }}
            onMouseLeave={(e) => {
              (e.currentTarget as HTMLElement).style.color = "var(--text-muted)";
              (e.currentTarget as HTMLElement).style.background = "transparent";
            }}
          >
            <IconSignOut />
          </button>
        </Link>

        <p className="mt-2 text-center text-[10px] font-semibold uppercase tracking-wider" style={{ color: "var(--text-muted)" }}>
          {role}
        </p>
      </div>
    </nav>
  );
}

export { Sidebar as Navigation };

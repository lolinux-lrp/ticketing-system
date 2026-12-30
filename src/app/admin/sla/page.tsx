"use client";

import { useSession } from "next-auth/react";
import { AdminSlaSection } from "@/components/admin/AdminSlaSection";

export default function AdminSlaPage() {
  const { data: session, status } = useSession();

  if (status === "loading") {
    return (
      <div className="p-8 flex items-center gap-2" style={{ color: "var(--text-muted)" }}>
        <span className="w-4 h-4 border-2 border-current border-t-transparent rounded-full animate-spin" />
        Loading...
      </div>
    );
  }

  if (!session || (session.user as { role?: string }).role !== "ADMIN") {
    return (
      <div
        className="m-8 p-4 rounded-xl text-sm font-medium"
        style={{
          background: "rgba(239,68,68,0.08)",
          color: "#ef4444",
          border: "1px solid rgba(239,68,68,0.2)",
        }}
      >
        Unauthorized. You must be an Admin to access this page.
      </div>
    );
  }

  return (
    <div className="p-6 max-w-4xl mx-auto">
      <AdminSlaSection />
    </div>
  );
}

"use client";

import { useEffect, useState } from "react";
import { getSupabase } from "@/lib/supabase";

type Result = {
  status: "pass" | "fail" | "error";
  label: string;
  detail: string;
};

const KNOWN_ORGANISATIONS = [
  { id: "d343ea3c-6c19-48f8-bf06-d47f883debcb", name: "Ihsan Sweets & Supplies" },
  { id: "942bd32f-b4fc-4f10-b3fc-de1ef1df28ff", name: "Jawad General store" },
];

export default function TenantIsolationCheck() {
  const [loading, setLoading] = useState(true);
  const [results, setResults] = useState<Result[]>([]);
  const [business, setBusiness] = useState("");

  useEffect(() => {
    let cancelled = false;
    let timedOut = false;
    const timeoutId = window.setTimeout(() => {
      timedOut = true;
      setResults([{
        status: "error",
        label: "Tenant isolation check",
        detail: "The security check timed out while waiting for the database. Please run it again when your internet connection is stable.",
      }]);
      setLoading(false);
    }, 20000);
    async function runCheck() {
      const supabase = getSupabase();
      const output: Result[] = [];
      try {
        const { data: userData, error: userError } = await supabase.auth.getUser();
        if (userError || !userData.user) {
          output.push({ status: "error", label: "Signed-in session", detail: "No valid signed-in session was found in this browser." });
          if (!cancelled) { setResults(output); setLoading(false); }
          return;
        }

        const { data: memberships, error: membershipError } = await supabase
          .from("etihad_memberships")
          .select("org_id, role, active")
          .eq("user_id", userData.user.id)
          .eq("active", true);

        if (membershipError || !memberships?.length) {
          output.push({ status: "error", label: "Active business membership", detail: "Could not verify an active business membership." });
          if (!cancelled) { setResults(output); setLoading(false); }
          return;
        }

        const ownOrgIds = new Set(memberships.map((membership) => membership.org_id));
        const own = KNOWN_ORGANISATIONS.find((org) => ownOrgIds.has(org.id));
        setBusiness(own?.name || "Your signed-in business");

        output.push({
          status: "pass",
          label: "Authenticated session",
          detail: "Supabase validated the signed-in user. No credentials were displayed or transmitted to this page.",
        });
        output.push({
          status: "pass",
          label: "Own business membership",
          detail: "The signed-in user can read their active membership through the authenticated API.",
        });

        const otherOrganisations = KNOWN_ORGANISATIONS.filter((org) => !ownOrgIds.has(org.id));
        if (!otherOrganisations.length) {
          output.push({ status: "error", label: "Cross-business isolation", detail: "No other known test organisation was available for comparison." });
        } else {
          for (const other of otherOrganisations) {
            const { count, error } = await supabase
              .from("etihad_records")
              .select("record_id", { count: "exact", head: true })
              .eq("org_id", other.id);

            if (error) {
              output.push({
                status: "error",
                label: "Cross-business isolation",
                detail: "The API returned an error while checking access to the other business. This is inconclusive, not a pass.",
              });
            } else if ((count || 0) === 0) {
              output.push({
                status: "pass",
                label: "Cross-business isolation",
                detail: "The authenticated API returned zero visible records for the other business.",
              });
            } else {
              output.push({
                status: "fail",
                label: "Cross-business isolation",
                detail: "The authenticated API exposed records belonging to another business. No record contents were downloaded.",
              });
            }
          }
        }
      } catch {
        output.push({ status: "error", label: "Tenant isolation check", detail: "The check could not complete. Please retry while online." });
      }
      if (!cancelled && !timedOut) { setResults(output); setLoading(false); }
    }
    void runCheck();
    return () => { cancelled = true; window.clearTimeout(timeoutId); };
  }, []);

  const allPassed = results.length > 0 && results.every((result) => result.status === "pass");

  return (
    <main style={{ maxWidth: 680, margin: "0 auto", padding: "28px 18px", fontFamily: "Arial, sans-serif", color: "#142b43" }}>
      <a href="/" style={{ color: "#1764a0", textDecoration: "none" }}>← Back to workspace</a>
      <h1 style={{ fontSize: 26, margin: "24px 0 8px" }}>Business data isolation check</h1>
      <p style={{ color: "#526579", lineHeight: 1.6 }}>Read-only security test using the current signed-in Supabase session. It checks access counts only; it does not download business records or change data.</p>
      {loading ? <p role="status">Checking your signed-in session and business access…</p> : <>
        {business && <p><strong>Current business:</strong> {business}</p>}
        <section aria-live="polite">
          {results.map((result, index) => (
            <article key={index} style={{ border: "1px solid #d9e2ea", borderRadius: 12, padding: 14, margin: "12px 0" }}>
              <strong>{result.status === "pass" ? "PASS" : result.status === "fail" ? "FAIL" : "INCONCLUSIVE"} · {result.label}</strong>
              <p style={{ margin: "7px 0 0", color: "#526579", lineHeight: 1.5 }}>{result.detail}</p>
            </article>
          ))}
        </section>
        <p style={{ fontWeight: 700, color: allPassed ? "#167448" : "#9a5a10" }}>
          {allPassed ? "All checks passed for this signed-in account." : "Do not treat this result as a pass unless every check says PASS."}
        </p>
        <button type="button" onClick={() => window.location.reload()} style={{ border: 0, borderRadius: 9, padding: "12px 16px", background: "#173b5e", color: "white", fontWeight: 700 }}>Run check again</button>
      </>}
    </main>
  );
}

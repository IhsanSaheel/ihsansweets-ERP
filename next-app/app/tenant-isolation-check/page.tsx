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

function withTimeout<T>(promise: PromiseLike<T>, label: string, ms = 12000): Promise<T> {
  return Promise.race([
    Promise.resolve(promise),
    new Promise<T>((_, reject) => window.setTimeout(() => reject(new Error(label)), ms)),
  ]);
}

export default function TenantIsolationCheck() {
  const [loading, setLoading] = useState(true);
  const [stage, setStage] = useState("Preparing the read-only security check…");
  const [results, setResults] = useState<Result[]>([]);
  const [business, setBusiness] = useState("");

  useEffect(() => {
    let cancelled = false;

    async function runCheck() {
      const output: Result[] = [];
      const finish = (items: Result[]) => {
        if (!cancelled) {
          setResults(items);
          setLoading(false);
        }
      };

      try {
        setStage("Checking the saved sign-in session…");
        const supabase = getSupabase();
        // getSession reads the locally saved session; getUser makes an extra Auth
        // network round-trip that can stall before the database checks begin.
        const { data: sessionData, error: sessionError } = await withTimeout(
          supabase.auth.getSession(),
          "The saved sign-in session could not be read within 12 seconds."
        );
        const session = sessionData.session;
        if (sessionError || !session?.user) {
          finish([{
            status: "error",
            label: "Signed-in session",
            detail: "No saved signed-in session was available in this browser. Sign in to your business and run the check again.",
          }]);
          return;
        }

        setStage("Checking your active business membership…");
        const { data: memberships, error: membershipError } = await withTimeout(
          supabase
            .from("etihad_memberships")
            .select("org_id, role, active")
            .eq("user_id", session.user.id)
            .eq("active", true),
          "The business-membership database request did not finish within 12 seconds."
        );

        if (membershipError || !memberships?.length) {
          finish([{
            status: "error",
            label: "Active business membership",
            detail: "The database did not confirm an active business membership. This is inconclusive, not a pass.",
          }]);
          return;
        }

        const ownOrgIds = new Set(memberships.map((membership) => membership.org_id));
        const own = KNOWN_ORGANISATIONS.find((org) => ownOrgIds.has(org.id));
        setBusiness(own?.name || "Your signed-in business");

        output.push({
          status: "pass",
          label: "Saved sign-in session",
          detail: "A signed-in Supabase session is present in this browser.",
        });
        output.push({
          status: "pass",
          label: "Own business membership",
          detail: "The authenticated database API returned an active membership for this account.",
        });

        const otherOrganisations = KNOWN_ORGANISATIONS.filter((org) => !ownOrgIds.has(org.id));
        if (!otherOrganisations.length) {
          output.push({
            status: "error",
            label: "Cross-business isolation",
            detail: "No other known test organisation was available for comparison.",
          });
        } else {
          for (const other of otherOrganisations) {
            setStage("Checking that another business's records are not visible…");
            const { count, error } = await withTimeout(
              supabase
                .from("etihad_records")
                .select("record_id", { count: "exact", head: true })
                .eq("org_id", other.id),
              "The cross-business database request did not finish within 12 seconds."
            );

            if (error) {
              output.push({
                status: "error",
                label: "Cross-business isolation",
                detail: "The database returned an error while checking access to the other business. This is inconclusive, not a pass.",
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
        finish(output);
      } catch (error) {
        const detail = error instanceof Error
          ? error.message
          : "The check could not complete. This is inconclusive, not a pass.";
        finish([{
          status: "error",
          label: "Tenant isolation check",
          detail: `${detail} No business data was changed.`,
        }]);
      }
    }

    void runCheck();
    return () => { cancelled = true; };
  }, []);

  const allPassed = results.length > 0 && results.every((result) => result.status === "pass");

  return (
    <main style={{ maxWidth: 680, margin: "0 auto", padding: "28px 18px", fontFamily: "Arial, sans-serif", color: "#142b43" }}>
      <a href="/" style={{ color: "#1764a0", textDecoration: "none" }}>← Back to workspace</a>
      <h1 style={{ fontSize: 26, margin: "24px 0 8px" }}>Business data isolation check</h1>
      <p style={{ color: "#526579", lineHeight: 1.6 }}>Read-only security test using the current signed-in Supabase session. It checks access counts only; it does not download business records or change data.</p>
      {loading ? <p role="status">{stage}</p> : <>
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

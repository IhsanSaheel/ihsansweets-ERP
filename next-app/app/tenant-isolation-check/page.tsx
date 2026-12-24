"use client";

import { useEffect, useState } from "react";

type Result = {
  status: "pass" | "fail" | "error";
  label: string;
  detail: string;
};

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || "https://njzhtxrmrqhuxhytxaay.supabase.co";
const SUPABASE_KEY = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || "sb_publishable_HY1y3VDURIKAP7izixmtuQ_b-ezXoiA";
const STORAGE_KEY = "sb-njzhtxrmrqhuxhytxaay-auth-token";

const KNOWN_ORGANISATIONS = [
  { id: "d343ea3c-6c19-48f8-bf06-d47f883debcb", name: "Ihsan Sweets & Supplies" },
  { id: "942bd32f-b4fc-4f10-b3fc-de1ef1df28ff", name: "Jawad General store" },
];

function requestWithTimeout(url: string, accessToken: string, method: "GET" | "HEAD" = "GET") {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 12000);
  return fetch(url, {
    method,
    signal: controller.signal,
    headers: {
      apikey: SUPABASE_KEY,
      Authorization: `Bearer ${accessToken}`,
      ...(method === "HEAD" ? { Prefer: "count=exact", Range: "0-0", "Range-Unit": "items" } : {}),
    },
  }).finally(() => window.clearTimeout(timeout));
}

export default function TenantIsolationCheck() {
  const [loading, setLoading] = useState(true);
  const [stage, setStage] = useState("Preparing the read-only security check…");
  const [results, setResults] = useState<Result[]>([]);
  const [business, setBusiness] = useState("");

  useEffect(() => {
    let cancelled = false;
    const finish = (items: Result[]) => {
      if (!cancelled) {
        setResults(items);
        setLoading(false);
      }
    };

    async function runCheck() {
      try {
        setStage("Reading the saved sign-in session from this browser…");
        // Read the standard Supabase auth storage entry directly. This avoids
        // waiting on the SDK's cross-tab auth lock during getSession().
        const stored = window.localStorage.getItem(STORAGE_KEY);
        if (!stored) {
          finish([{ status: "error", label: "Signed-in session", detail: "No saved Supabase session was found in this browser. Sign in to your business and run the check again." }]);
          return;
        }

        let session: { access_token?: string; expires_at?: number; user?: { id?: string } };
        try {
          session = JSON.parse(stored);
        } catch {
          finish([{ status: "error", label: "Signed-in session", detail: "The saved Supabase session could not be read. Sign in again, then rerun the check." }]);
          return;
        }

        if (!session.access_token || !session.user?.id) {
          finish([{ status: "error", label: "Signed-in session", detail: "The saved Supabase session is incomplete. Sign in again, then rerun the check." }]);
          return;
        }
        if (session.expires_at && session.expires_at * 1000 <= Date.now()) {
          finish([{ status: "error", label: "Signed-in session", detail: "The saved access session has expired. Sign in again, then rerun the check." }]);
          return;
        }

        const output: Result[] = [{
          status: "pass",
          label: "Saved sign-in session",
          detail: "A valid, unexpired Supabase access session was found in this browser.",
        }];

        setStage("Checking your active business membership…");
        const membershipUrl = new URL("/rest/v1/etihad_memberships", SUPABASE_URL);
        membershipUrl.search = new URLSearchParams({
          select: "org_id,role,active",
          user_id: `eq.${session.user.id}`,
          active: "eq.true",
        }).toString();
        const membershipResponse = await requestWithTimeout(membershipUrl.toString(), session.access_token);
        if (!membershipResponse.ok) {
          finish([...output, { status: "error", label: "Active business membership", detail: `The authenticated database request returned HTTP ${membershipResponse.status}. This is inconclusive, not a pass.` }]);
          return;
        }
        const memberships = await membershipResponse.json() as Array<{ org_id: string }>;
        if (!memberships.length) {
          finish([...output, { status: "error", label: "Active business membership", detail: "The database did not confirm an active business membership. This is inconclusive, not a pass." }]);
          return;
        }

        const ownOrgIds = new Set(memberships.map((membership) => membership.org_id));
        const own = KNOWN_ORGANISATIONS.find((org) => ownOrgIds.has(org.id));
        setBusiness(own?.name || "Your signed-in business");
        output.push({
          status: "pass",
          label: "Own business membership",
          detail: "The authenticated database API returned an active membership for this account.",
        });

        const otherOrganisations = KNOWN_ORGANISATIONS.filter((org) => !ownOrgIds.has(org.id));
        if (!otherOrganisations.length) {
          output.push({ status: "error", label: "Cross-business isolation", detail: "No other known test organisation was available for comparison." });
        } else {
          for (const other of otherOrganisations) {
            setStage("Checking that another business's records are not visible…");
            const recordsUrl = new URL("/rest/v1/etihad_records", SUPABASE_URL);
            recordsUrl.search = new URLSearchParams({
              select: "record_id",
              org_id: `eq.${other.id}`,
            }).toString();
            const response = await requestWithTimeout(recordsUrl.toString(), session.access_token, "HEAD");
            if (!response.ok) {
              output.push({ status: "error", label: "Cross-business isolation", detail: `The database returned HTTP ${response.status} while checking access to the other business. This is inconclusive, not a pass.` });
              continue;
            }
            const contentRange = response.headers.get("content-range");
            const countText = contentRange?.split("/")[1];
            const count = countText && countText !== "*" ? Number(countText) : NaN;
            if (!Number.isFinite(count)) {
              output.push({ status: "error", label: "Cross-business isolation", detail: "The database did not provide a reliable access count. This is inconclusive, not a pass." });
            } else if (count === 0) {
              output.push({ status: "pass", label: "Cross-business isolation", detail: "The authenticated API returned zero visible records for the other business." });
            } else {
              output.push({ status: "fail", label: "Cross-business isolation", detail: "The authenticated API exposed records belonging to another business. No record contents were downloaded." });
            }
          }
        }
        finish(output);
      } catch (error) {
        const detail = error instanceof Error && error.name === "AbortError"
          ? "A read-only database request did not finish within 12 seconds."
          : error instanceof Error ? error.message : "The check could not complete.";
        finish([{ status: "error", label: "Tenant isolation check", detail: `${detail} This is inconclusive, not a pass. No business data was changed.` }]);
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

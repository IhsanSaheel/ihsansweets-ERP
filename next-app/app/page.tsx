"use client";

import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import { POSWorkspace, ProductManager } from "./workspaces";
import { PeopleWorkspace, ReportsWorkspace, SettingsWorkspace } from "./management";
import { CustomerWorkspace, SupplierWorkspace, PurchaseWorkspace, ReturnsWorkspace, PaymentWorkspace, TransferWorkspace, ExpenseWorkspace, BranchWorkspace, CashRegisterWorkspace, RecycleBinWorkspace } from "./commerce";
import type { Session } from "@supabase/supabase-js";
import { getSupabase } from "@/lib/supabase";
import TurnstileCaptcha from "./components/TurnstileCaptcha";
import { getOfflineBusinessSnapshot, saveOfflineBusinessSnapshot, OFFLINE_SNAPSHOT_MAX_AGE_MS, type OfflineBusinessRow } from "@/lib/offline-business";
import { listPendingRecordMutations, removePendingRecordMutation } from "@/lib/offline-records";
import { listPendingSales, updatePendingSale, removePendingSale } from "@/lib/offline-sales";
type RecordRow = { collection: string; record_id: string; branch_ids: string[]; data: Record<string, any>; updated_at: string; updated_by?: string };
type ModuleKey = "sync" | "overview" | "stockvalue" | "outstanding" | "cashregister" | "sales" | "returns" | "products" | "customers" | "purchases" | "suppliers" | "expenses" | "branches" | "payments" | "transfers" | "reports" | "employees" | "settings" | "recyclebin";
const NAV: { group: string; items: { id: ModuleKey; label: string; icon: string }[] }[] = [
  { group: "WORKSPACE", items: [{id:"overview",label:"Overview",icon:"⌂"},{id:"cashregister",label:"Cash register",icon:"＄"},{id:"sales",label:"Sales & POS",icon:"▣"},{id:"returns",label:"Sales returns",icon:"↩"},{id:"customers",label:"Customer & Ledger",icon:"♙"},{id:"purchases",label:"Purchases",icon:"⇩"},{id:"suppliers",label:"Suppliers",icon:"♧"},{id:"expenses",label:"Expenses",icon:"−"}] },
  { group: "PRODUCT & RESTOCK", items: [{id:"products",label:"Product & Restock",icon:"▤"}] },
  { group: "MANAGEMENT", items: [{id:"branches",label:"Branches",icon:"⌖"},{id:"payments",label:"Payments",icon:"＄"},{id:"reports",label:"Reports & analytics",icon:"▥"},{id:"employees",label:"Employees & payroll",icon:"♧"}] },
  { group: "SYSTEM", items: [{id:"sync",label:"Sync monitor",icon:"⇅"},{id:"recyclebin",label:"Recycle Bin",icon:"▣"},{id:"settings",label:"Settings",icon:"⚙"}] },
];
const COLLECTION: Partial<Record<ModuleKey,string>> = {sales:"mberp_sales",returns:"mberp_sales_returns",products:"mberp_products",branches:"mberp_branches",payments:"mberp_payments",transfers:"mberp_transfers",purchases:"mberp_purchases",suppliers:"mberp_suppliers"};
const BRAND_LOGO_URL = "/ihsan-sweets-logo.png?v=20261204-png-brand";
const money = (v:number) => new Intl.NumberFormat("en-PK",{style:"currency",currency:"PKR",maximumFractionDigits:0}).format(Number.isFinite(v)?v:0);
const dateLabel = (v:any) => { const d = new Date(v); return Number.isNaN(d.getTime()) ? "—" : d.toLocaleDateString("en-PK",{timeZone:"Asia/Karachi",day:"2-digit",month:"short",year:"numeric"}); };
const pakistanDateKey=(v:any)=>{if(!v)return "";const raw=String(v);if(/^\d{4}-\d{2}-\d{2}$/.test(raw))return raw;const d=new Date(v);return Number.isNaN(d.getTime())?"":new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Karachi",year:"numeric",month:"2-digit",day:"2-digit"}).format(d);};
const shiftPakistanDate=(key:string,days:number)=>{const d=new Date(key+"T12:00:00Z");d.setUTCDate(d.getUTCDate()+days);return d.toISOString().slice(0,10);};
const pakistanDateLabel=(key:string,options:Intl.DateTimeFormatOptions)=>new Intl.DateTimeFormat("en-PK",{timeZone:"Asia/Karachi",...options}).format(new Date(key+"T12:00:00Z"));
const amount = (v:any) => Number(v || 0);
const invoiceBalance = (sale:any, returnApplied=0) => {
  const stored=amount(sale?.balance), total=amount(sale?.total), paid=amount(sale?.paid), applied=amount(returnApplied);
  return Math.abs(total-paid-applied-stored)>0.01 ? Math.max(0,total-paid-applied) : Math.max(0,stored);
};
const OFFLINE_LAST_USER_KEY = "etihad-prime-offline-user";
const OFFLINE_LAST_EMAIL_KEY = "etihad-prime-offline-email";
const isNetworkFailure = (error:any) => !navigator.onLine || /fetch|network|timeout|offline|load failed|connection|request failed|temporarily unavailable/i.test(String(error?.message||error||""));

const isSupabaseReachable = async () => {
  const baseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || "https://njzhtxrmrqhuxhytxaay.supabase.co";
  const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || "";
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 5000);
  try {
    // Any HTTP response confirms the Supabase host is reachable; a 401/404
    // is still different from a network failure.
    await fetch(baseUrl + "/rest/v1/", {
      method: "GET",
      headers: publishableKey ? { apikey: publishableKey } : {},
      cache: "no-store",
      signal: controller.signal,
    });
    return true;
  } catch {
    return false;
  } finally {
    window.clearTimeout(timeout);
  }
};

export default function Home() {
  const supabase = useMemo(() => getSupabase(), []);
  const [session,setSession] = useState<Session|null>(null);
  const [offlineUserId,setOfflineUserId] = useState("");
  const [email,setEmail] = useState("");
  const [password,setPassword] = useState("");
  const [authMode,setAuthMode] = useState<"signin"|"signup">("signin");
  const [registrationName,setRegistrationName] = useState("");
  const [registrationBusiness,setRegistrationBusiness] = useState("");
  const [captchaToken,setCaptchaToken] = useState("");
  const [captchaResetKey,setCaptchaResetKey] = useState(0);
  const turnstileSiteKey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY || "";
  const [busy,setBusy] = useState(false);
  const [loading,setLoading] = useState(true);
  const [error,setError] = useState("");
  const [resetNotice,setResetNotice] = useState("");
  const [rows,setRows] = useState<RecordRow[]>([]);
  const [offlineMode,setOfflineMode] = useState(false);
  const [module,setModule] = useState<ModuleKey>("overview");
  const [orgName,setOrgName] = useState("My Business Choice");
  const [orgId,setOrgId] = useState("");
  const [branchIds,setBranchIds] = useState<string[]>([]);
  const [ownerBranchId,setOwnerBranchId] = useState("all");
  const [role,setRole] = useState("");
  const [permissions,setPermissions] = useState<Record<string,boolean>>({});
  const [userEmail,setUserEmail] = useState("");
  const [mobileNav,setMobileNav] = useState(false);
  const [profileOpen,setProfileOpen] = useState(false);
  const [passwordPanelOpen,setPasswordPanelOpen] = useState(false);
  const [newPassword,setNewPassword] = useState("");
  const [confirmNewPassword,setConfirmNewPassword] = useState("");
  const [passwordBusy,setPasswordBusy] = useState(false);
  const [passwordMessage,setPasswordMessage] = useState("");
  const [accountUsername,setAccountUsername] = useState("");
  const [accountNameEditing,setAccountNameEditing] = useState(false);
  const [accountNameBusy,setAccountNameBusy] = useState(false);
  const [accountNameMessage,setAccountNameMessage] = useState("");
  const [query,setQuery] = useState("");
  const [clockTime,setClockTime] = useState(()=>new Date());
  const [selectedActivityDate,setSelectedActivityDate] = useState("");
  const [dashboardRange,setDashboardRange] = useState<"today"|"week"|"month"|"lastMonth"|"custom">("month");
  const [customStart,setCustomStart] = useState("");
  const [customEnd,setCustomEnd] = useState("");
  const [salesStartTab,setSalesStartTab] = useState<"new"|"history">("new");
  const [productSection,setProductSection] = useState("products");
  const [syncOnline,setSyncOnline] = useState(true);
  const [syncBusy,setSyncBusy] = useState(false);
  const [syncMessage,setSyncMessage] = useState("");
  const [pendingSalesCount,setPendingSalesCount] = useState(0);
  const [pendingSalesFailed,setPendingSalesFailed] = useState(0);
  const [pendingChangesCount,setPendingChangesCount] = useState(0);
  const [lastSyncAt,setLastSyncAt] = useState<number|null>(null);

  useEffect(()=>{const timer=window.setInterval(()=>setClockTime(new Date()),1000);return ()=>window.clearInterval(timer);},[]);

  const loadBusiness = useCallback(async (userId:string, forceOffline=false, requestedBusinessName="") => {
    setLoading(true); setError("");
    const restoreOfflineSnapshot = async (offlineFallback=true) => {
      try {
        const snapshot = await getOfflineBusinessSnapshot(userId);
        if (!snapshot || !snapshot.orgId || Date.now()-snapshot.cachedAt>OFFLINE_SNAPSHOT_MAX_AGE_MS) return false;
        setOrgId(snapshot.orgId); setOrgName(snapshot.orgName||"My Business Choice"); setBranchIds(snapshot.branchIds||[]);
        setRole(String(snapshot.role||"staff").trim().toLowerCase()); setPermissions(snapshot.permissions||{});
        // Paint the decrypted snapshot before waiting for the offline mutation
        // queue. This keeps local startup independent of a second IndexedDB read.
        setRows([...(snapshot.rows as RecordRow[])]);
        setOfflineMode(offlineFallback); // Keep the owner on the section they selected; offline mode must not force a restricted landing page.
        if(offlineFallback) setError("OFFLINE MODE · Using this device’s saved business records from "+new Date(snapshot.cachedAt).toLocaleString()+". Figures may be out of date; new sales will remain pending until synchronised.");
        setLoading(false);
        // Merge pending local changes after first paint. Functional state update
        // prevents this asynchronous merge from overwriting a newer cloud refresh.
        void listPendingRecordMutations(snapshot.orgId,userId).then(queuedMutations=>{
          if(!queuedMutations.length) return;
          setRows(currentRows=>{
            const merged=[...currentRows];
            for(const mutation of queuedMutations){
              const row:RecordRow={collection:mutation.collection,record_id:mutation.recordId,branch_ids:mutation.branchIds,data:mutation.data,updated_at:new Date(mutation.createdAt).toISOString(),updated_by:mutation.updatedBy};
              const index=merged.findIndex(item=>item.collection===row.collection&&item.record_id===row.record_id);
              if(index>=0)merged[index]=row;else merged.push(row);
            }
            return merged;
          });
        }).catch(queueError=>console.warn("Could not merge pending offline changes into the first paint.",queueError));
        return true;
      } catch { return false; }
    };
    // A browser can report navigator.onLine=true even when its network cannot
    // reach Supabase. A missing auth session must therefore be able to restore
    // only the previously authenticated device's encrypted local POS snapshot.
    if (forceOffline || !navigator.onLine) {
      setOfflineMode(true);
      if (!(await restoreOfflineSnapshot())) setError("Offline workspace is not prepared on this device yet. Connect and sign in once to securely cache your business records.");
      setLoading(false); return;
    }
    setOfflineMode(false);
    // Stale-while-revalidate: paint the encrypted local workspace immediately,
    // then continue with the authoritative cloud membership and record refresh.
    // Keep online mode enabled so new transactions still use the normal sync path.
    await restoreOfflineSnapshot(false);
    const {data: memberships,error: memberError} = await supabase.from("etihad_memberships").select("org_id,role,active,branch_ids,permissions").eq("user_id",userId).eq("active",true);
    if(memberError) {
      if (isNetworkFailure(memberError) && await restoreOfflineSnapshot()) return;
      setError("Your account could not load its business membership. Please reconnect and try again."); setLoading(false); return;
    }
    if(!memberships?.length) {
      // Provision a new tenant only after a verified user signs in.
      const requestedBusiness = String(requestedBusinessName || "").trim();
      if(requestedBusiness) {
        const {data:newOrgId,error:createOrgError}=await supabase.rpc("etihad_create_organization",{p_name:requestedBusiness});
        if(!createOrgError && newOrgId) { window.location.reload(); return; }
        setError(createOrgError?.message || "We could not finish setting up your business. Please contact support.");
      } else {
        setError("This account is not linked to a business yet. Register your business or ask your business owner for an invitation.");
      }
      setRows([]); setOrgId(""); setBranchIds([]); setRole(""); setPermissions({}); setOfflineMode(false); setLoading(false); return;
    }
    const membership = memberships[0];
    // Reconcile authorised local product changes before downloading the latest
    // catalogue. Upserts are idempotent by the existing organisation/collection/id key.
    try{
      const queuedMutations=await listPendingRecordMutations(membership.org_id,userId);
      for(const mutation of queuedMutations){
        const {error:syncError}=await supabase.from("etihad_records").upsert({
          org_id:membership.org_id,collection:mutation.collection,record_id:mutation.recordId,
          branch_ids:mutation.branchIds,data:mutation.data,updated_by:userId
        },{onConflict:"org_id,collection,record_id"});
        if(!syncError)await removePendingRecordMutation(mutation.id);
      }
    }catch(syncQueueError){console.warn("Offline product changes remain queued for a later sync.",syncQueueError);}
    setOrgId(membership.org_id);
    setBranchIds(Array.isArray(membership.branch_ids) ? membership.branch_ids : []);
    setRole(String(membership.role || "staff").trim().toLowerCase());
    setPermissions((membership.permissions && typeof membership.permissions==="object") ? membership.permissions : {});
    // Fetch organisation details alongside the records instead of serially.
    const orgPromise = supabase.from("etihad_organizations").select("name").eq("id",membership.org_id).maybeSingle();

    // Supabase's default row cap can silently truncate a large business.
    // Fetch stable, ordered pages in small parallel groups to reduce startup
    // time without sacrificing complete POS history or stock calculations.
    const allRecords: RecordRow[] = [];
    let recordsError: Error | null = null;
    const pageSize = 1000;
    const fetchRecordPage = async (from:number) => {
      const {data,error} = await supabase
        .from("etihad_records")
        .select("collection,record_id,branch_ids,data,updated_at,updated_by")
        .eq("org_id",membership.org_id)
        .order("updated_at",{ascending:false})
        .order("record_id",{ascending:true})
        .range(from,from+pageSize-1);
      return {data,error};
    };
    const firstPage = await fetchRecordPage(0);
    if(firstPage.error) recordsError = firstPage.error;
    else {
      const firstBatch = (firstPage.data||[]) as RecordRow[];
      allRecords.push(...firstBatch);
      let offset = pageSize;
      let finished = firstBatch.length < pageSize;
      while(!finished && !recordsError) {
        const offsets = Array.from({length:4},(_,index)=>offset+index*pageSize);
        const pages = await Promise.all(offsets.map(fetchRecordPage));
        for(let index=0;index<pages.length;index++) {
          const result=pages[index];
          if(result.error) { recordsError=result.error; break; }
          const batch=(result.data||[]) as RecordRow[];
          allRecords.push(...batch);
          if(batch.length<pageSize) { finished=true; break; }
        }
        offset += offsets.length*pageSize;
      }
    }
    const {data:org} = await orgPromise;
    if(org?.name) setOrgName(org.name);
    if(recordsError) {
      if (isNetworkFailure(recordsError) && await restoreOfflineSnapshot()) return;
      setError("Your account is signed in, but business records could not be loaded. Reconnect and refresh; existing screen data has been kept.");
    } else {
      setRows(allRecords); setOfflineMode(false);
      // Show the live workspace immediately. Secure offline caching continues
      // in the background so encryption/storage time does not block startup.
      setLoading(false);
      const snapshotRows = allRecords as OfflineBusinessRow[];
      void saveOfflineBusinessSnapshot({userId,orgId:membership.org_id,orgName:org?.name||"My Business Choice",branchIds:Array.isArray(membership.branch_ids)?membership.branch_ids:[],role:String(membership.role||"staff").trim().toLowerCase(),permissions:(membership.permissions&&typeof membership.permissions==="object")?membership.permissions:{},cachedAt:Date.now(),rows:snapshotRows})
        .then(()=>{try { if(navigator.storage?.persist) void navigator.storage.persist().catch(()=>false); } catch {}})
        .catch((cacheError:any)=>setError("Your business records loaded, but the secure offline copy could not be saved on this device. Keep the app open and reconnect before using offline mode. "+String(cacheError?.message||cacheError||"")));
    }
    if(recordsError) setLoading(false);
  },[supabase]);

  const refreshSyncCounts = useCallback(async () => {
    const userId=session?.user.id || offlineUserId;
    if(!userId || !orgId) return;
    try {
      const [sales,changes]=await Promise.all([listPendingSales(orgId,userId),listPendingRecordMutations(orgId,userId)]);
      setPendingSalesCount(sales.length);
      setPendingSalesFailed(sales.filter(item=>item.status==="failed").length);
      setPendingChangesCount(changes.length);
    } catch(error) { console.warn("Could not read pending sync counts.",error); }
  },[session?.user.id,offlineUserId,orgId]);
  useEffect(()=>{
    const updateNetwork=()=>setSyncOnline(navigator.onLine);
    updateNetwork();
    window.addEventListener("online",updateNetwork);
    window.addEventListener("offline",updateNetwork);
    return ()=>{window.removeEventListener("online",updateNetwork);window.removeEventListener("offline",updateNetwork);};
  },[]);
  useEffect(()=>{
    void refreshSyncCounts();
    const timer=window.setInterval(()=>void refreshSyncCounts(),15000);
    return ()=>window.clearInterval(timer);
  },[refreshSyncCounts,rows.length,offlineMode]);
  const runSafeSync = useCallback(async (automatic=false) => {
    const userId=session?.user.id || offlineUserId;
    if(!userId || !orgId) return;
    if(!navigator.onLine){setSyncOnline(false);setSyncMessage("Your records remain saved on this device. Connect to the internet to synchronise.");return;}
    if(syncBusy)return;
    setSyncBusy(true);setSyncMessage("Checking pending records…");
    let salesDone=0,changesDone=0,issues=0;
    try {
      const queuedSales=await listPendingSales(orgId,userId);
      // Automatic reconnect sync retries only pending items. Failed items stay visible for manual review.
      const sales=automatic?queuedSales.filter(item=>item.status==="pending"):queuedSales;
      for(const item of sales){
        try {
          if(item.status==="failed") await updatePendingSale({...item,status:"pending",lastError:undefined});
          const {data,error}=await supabase.rpc("etihad_create_sale",item.rpcArgs);
          if(error || !data?.success){
            const detail=error?.message||"The server could not confirm this sale.";
            const transient=!error?.code && /fetch|network|timeout|offline|load failed|connection|request failed|temporarily unavailable/i.test(detail);
            await updatePendingSale({...item,status:transient?"pending":"failed",lastError:detail});
            issues++; if(transient) break;
          } else { await removePendingSale(item.id); salesDone++; }
        } catch { issues++; break; }
      }
      const changes=await listPendingRecordMutations(orgId,userId);
      for(const mutation of changes){
        const {error}=await supabase.from("etihad_records").upsert({org_id:orgId,collection:mutation.collection,record_id:mutation.recordId,branch_ids:mutation.branchIds,data:mutation.data,updated_by:userId},{onConflict:"org_id,collection,record_id"});
        if(error){issues++;break;}
        await removePendingRecordMutation(mutation.id);changesDone++;
      }
      if(salesDone||changesDone){await loadBusiness(userId);setLastSyncAt(Date.now());}
      await refreshSyncCounts();
      setSyncMessage(issues?salesDone+" sales and "+changesDone+" changes synchronised. "+issues+" item(s) remain queued for attention.":"Sync check complete: "+salesDone+" sales and "+changesDone+" changes synchronised.");
    } catch(error:any) {
      setSyncMessage("Sync could not finish. Your unsynced records remain on this device. "+String(error?.message||"Please try again when connected."));
    } finally {setSyncBusy(false);await refreshSyncCounts();}
  },[session?.user.id,offlineUserId,orgId,supabase,syncBusy,refreshSyncCounts,loadBusiness]);

  useEffect(()=>{
    if(!syncOnline || !session?.user.id || !orgId || offlineMode || syncBusy) return;
    // Never auto-retry failed sales; only retry pending items after connectivity returns.
    if(pendingSalesCount<=pendingSalesFailed && pendingChangesCount===0) return;
    const timer=window.setTimeout(()=>void runSafeSync(true),1200);
    return ()=>window.clearTimeout(timer);
  },[syncOnline,session?.user.id,orgId,offlineMode,syncBusy,pendingSalesCount,pendingSalesFailed,pendingChangesCount,runSafeSync]);

  useEffect(() => {
    // Supabase emits INITIAL_SESSION after it has restored the persisted login.
    // Use this single auth event as the source of truth. Calling getSession()
    // alongside the auth listener can race the auth lock and leave the ERP
    // waiting forever before membership and records are fetched.
    let authEventSeen = false;
    let startupFallbackTimer: number | undefined;
    const restoreRememberedDevice = () => {
      const cachedUserId=localStorage.getItem(OFFLINE_LAST_USER_KEY)||"";
      if(cachedUserId) {
        setOfflineUserId(cachedUserId);
        setUserEmail(localStorage.getItem(OFFLINE_LAST_EMAIL_KEY)||"");
        void loadBusiness(cachedUserId,true);
      } else {
        setRows([]); setOrgId(""); setBranchIds([]); setRole(""); setPermissions({}); setOfflineMode(false); setLoading(false);
      }
    };
    const showSignInForExpiredSession = () => {
      setSession(null); setOfflineUserId(""); setRows([]); setOrgId(""); setBranchIds([]);
      setRole(""); setPermissions({}); setOfflineMode(false); setLoading(false);
      setError("Your sign-in session has expired. Please sign in again to reconnect to your business. Your saved offline records have not been deleted.");
    };
    const {data:{subscription}} = supabase.auth.onAuthStateChange((_event,next) => {
      authEventSeen = true;
      if(startupFallbackTimer!==undefined) window.clearTimeout(startupFallbackTimer);
      setSession(next);
      setUserEmail(next?.user.email || "");
      setLoading(Boolean(next?.user.id));
      window.setTimeout(async () => {
        if(next?.user.id) {
          localStorage.setItem(OFFLINE_LAST_USER_KEY,next.user.id);
          localStorage.setItem(OFFLINE_LAST_EMAIL_KEY,next.user.email || "");
          setOfflineUserId("");
          void loadBusiness(next.user.id,false,String(next.user.user_metadata?.business_name||""));
        } else {
          // Only enter offline mode when the device is genuinely disconnected
          // or the Supabase host cannot be reached. A reachable service plus a
          // missing session means the user needs to sign in again.
          const reachable = navigator.onLine ? await isSupabaseReachable() : false;
          if(!navigator.onLine || !reachable) restoreRememberedDevice();
          else if(localStorage.getItem(OFFLINE_LAST_USER_KEY)) showSignInForExpiredSession();
          else { setOfflineMode(false); setLoading(false); }
        }
      },0);
    });
    // Recover gracefully if auth initialisation itself stalls. Verify service
    // reachability before choosing between the saved offline workspace and sign-in.
    startupFallbackTimer = window.setTimeout(async () => {
      if(authEventSeen) return;
      const reachable = navigator.onLine ? await isSupabaseReachable() : false;
      if(authEventSeen) return;
      if(!navigator.onLine || !reachable) restoreRememberedDevice();
      else {
        const {data:{session:restoredSession}} = await supabase.auth.getSession();
        if(authEventSeen) return;
        if(restoredSession?.user?.id) {
          setSession(restoredSession);
          setUserEmail(restoredSession.user.email || "");
          localStorage.setItem(OFFLINE_LAST_USER_KEY,restoredSession.user.id);
          localStorage.setItem(OFFLINE_LAST_EMAIL_KEY,restoredSession.user.email || "");
          void loadBusiness(restoredSession.user.id,false,String(restoredSession.user.user_metadata?.business_name||""));
        } else if(localStorage.getItem(OFFLINE_LAST_USER_KEY)) showSignInForExpiredSession();
        else { setOfflineMode(false); setLoading(false); }
      }
    },5000);
    return () => {
      if(startupFallbackTimer!==undefined) window.clearTimeout(startupFallbackTimer);
      subscription.unsubscribe();
    };
  },[supabase,loadBusiness]);

  async function signIn(e:FormEvent) {
    e.preventDefault(); setError(""); setResetNotice("");
    if(!captchaToken){setError("Complete the security check before signing in.");return;}
    setBusy(true);
    const {error} = await supabase.auth.signInWithPassword({email:email.trim(),password,options:{captchaToken}});
    if(error) setError(error.message);
    setBusy(false); setCaptchaToken(""); setCaptchaResetKey(value=>value+1);
  }
  async function registerBusiness(e:FormEvent) {
    e.preventDefault();
    const company=registrationBusiness.trim(), person=registrationName.trim(), mail=email.trim();
    if(company.length<2){setError("Enter your business name.");return;}
    if(person.length<2){setError("Enter your full name.");return;}
    if(password.length<8){setError("Choose a password with at least 8 characters.");return;}
    if(!captchaToken){setError("Complete the security check before creating your business account.");return;}
    setBusy(true);setError("");setResetNotice("");
    const {data,error}=await supabase.auth.signUp({email:mail,password,options:{captchaToken,emailRedirectTo:window.location.origin+"/",data:{full_name:person,business_name:company,username:person}}});
    if(error){setError(error.message);setBusy(false);setCaptchaToken("");setCaptchaResetKey(value=>value+1);return;}
    setCaptchaToken("");setCaptchaResetKey(value=>value+1);
    if(data.session){
      // The authenticated session listener provisions the tenant through the
      // existing SECURITY DEFINER RPC, avoiding duplicate organisation rows.
      setResetNotice("Your account is ready. Setting up your private business workspace…");
    } else {
      setAuthMode("signin");
      setResetNotice("Registration received. Check your email to verify your address, then sign in. Your business workspace will be created automatically.");
    }
    setBusy(false);
  }
  async function sendPasswordReset(){if(!email.trim()){setError("Enter your email address first.");return;}if(!captchaToken){setError("Complete the security check before requesting a password reset.");return;}setBusy(true);setError("");setResetNotice("");const {error}=await supabase.auth.resetPasswordForEmail(email.trim(),{captchaToken,redirectTo:window.location.origin+"/reset-password"});if(error)setError(error.message);else setResetNotice("If this email belongs to an active account, a password reset link has been sent. Open it on this device, then change your password in Settings.");setBusy(false);setCaptchaToken("");setCaptchaResetKey(value=>value+1);}
  useEffect(()=>{
    const handleOffline=()=>setOfflineMode(true);
    const handleOnline=()=>{if(session?.user.id) void loadBusiness(activeUserId); else setOfflineMode(false);};
    window.addEventListener("offline",handleOffline); window.addEventListener("online",handleOnline);
    return ()=>{window.removeEventListener("offline",handleOffline);window.removeEventListener("online",handleOnline);};
  },[session,loadBusiness]);

  async function signOut() { if(!window.confirm("Log out of "+orgName+" on this device?")) return; localStorage.removeItem(OFFLINE_LAST_USER_KEY); localStorage.removeItem(OFFLINE_LAST_EMAIL_KEY); setOfflineUserId(""); await supabase.auth.signOut(); setProfileOpen(false); setModule("overview"); setPermissions({}); setRole(""); setOfflineMode(false); setRows([]); setOrgId(""); }
  useEffect(()=>{if(session?.user){setAccountUsername(String(session.user.user_metadata?.username||session.user.email?.split("@")[0]||""));}},[session?.user?.id,session?.user?.user_metadata?.username,session?.user?.email]);
  async function saveAccountUsername(){const next=accountUsername.trim();if(!/^[a-zA-Z0-9 ._-]{3,32}$/.test(next)){setAccountNameMessage("Use 3–32 letters, numbers, spaces, dots, underscores or hyphens.");return;}if(!session?.user){setAccountNameMessage("Sign in online to edit your account name.");return;}setAccountNameBusy(true);setAccountNameMessage("");const {data,error}=await supabase.auth.updateUser({data:{...session.user.user_metadata,username:next}});setAccountNameBusy(false);if(error){setAccountNameMessage(error.message);return;}if(data.user)setSession(current=>current?({...current,user:data.user!} as Session):current);setAccountNameEditing(false);setAccountNameMessage("Account name updated.");}

  async function changePassword(){setPasswordMessage("");if(newPassword.length<8){setPasswordMessage("Use at least 8 characters for your new password.");return;}if(newPassword!==confirmNewPassword){setPasswordMessage("The passwords do not match.");return;}setPasswordBusy(true);const {error}=await supabase.auth.updateUser({password:newPassword});setPasswordBusy(false);if(error){setPasswordMessage(error.message);return;}setNewPassword("");setConfirmNewPassword("");setPasswordMessage("Password updated successfully.");}

  const scopedRows = role==="owner" && ownerBranchId!=="all" ? rows.filter(r=>{
    if(r.collection==="mberp_branches")return true;
    const data=r.data||{};
    const rowBranchIds=Array.isArray(r.branch_ids)?r.branch_ids.map(String):[];
    const dataBranchIds=[data.branchId,data.branch_id,data.fromBranchId,data.toBranchId,data.sourceBranchId,data.destinationBranchId].filter(v=>v!==undefined&&v!==null&&String(v)!=="").map(String);
    if(rowBranchIds.includes(String(ownerBranchId))||dataBranchIds.includes(String(ownerBranchId)))return true;
    return rowBranchIds.length===0&&dataBranchIds.length===0;
  }) : rows;
  const records = (name:string) => scopedRows.filter(r=>r.collection===name).map(r=>r.data || {});
  const roleDefaults:Record<string,string[]>={owner:["cashregister","sales","returns","products","stockvalue","customers","purchases","suppliers","expenses","branches","payments","transfers","reports","employees","settings","outstanding"],manager:["cashregister","sales","returns","products","stockvalue","customers","purchases","suppliers","expenses","branches","payments","transfers","reports","employees","outstanding"],cashier:["cashregister","sales","returns","customers","payments","outstanding"],stockkeeper:["products","stockvalue","transfers","purchases"],accountant:["cashregister","sales","returns","customers","suppliers","payments","expenses","reports","outstanding"]};
  const permissionAliases:Record<string,string[]>={stockvalue:["products"],cashregister:["cashregister","payments","reports"],customers:["customers","customer_balances","sales"],outstanding:["customers","customer_balances","sales"],returns:["returns","sales_returns"],transfers:["transfers","stock"],products:["products"],sales:["sales"],purchases:["purchases"],suppliers:["suppliers"],payments:["payments"],expenses:["expenses"],reports:["reports"],employees:["employees"]};
  const permitted=(id:ModuleKey)=>{if(String(role).trim().toLowerCase()==="owner")return true;if(offlineMode)return id==="sales"||id==="overview"||id==="sync"||id==="outstanding";if(id==="overview")return true;if(id==="branches")return false;if(id==="settings"||id==="sync")return true;const hasExplicit=Object.keys(permissions).length>0;return hasExplicit?(permissionAliases[id]||[id]).some(key=>permissions[key]===true):(roleDefaults[role]||[]).includes(id);};
  const visibleNav=NAV.map(group=>({...group,items:group.items.filter(item=>permitted(item.id))})).filter(group=>group.items.length>0);
  useEffect(()=>{if(session&&!permitted(module))setModule("overview");},[role,permissions,module,session]);

  // Add accessible field labels to data tables so dense desktop tables become
  // readable record cards on narrow screens without horizontal scrolling.
  useEffect(()=>{
    const root=document.querySelector(".page-content");
    if(!root)return;
    const labelTables=()=>{
      root.querySelectorAll<HTMLTableElement>(".table-wrap table:not(.customer-directory-table):not(.responsive-product-table)").forEach(table=>{
        const headers=Array.from(table.querySelectorAll("thead tr:last-child th")).map(th=>(th.textContent||"").replace(/\\s+/g," ").trim());
        if(!headers.length)return;
        table.querySelectorAll<HTMLTableRowElement>("tbody tr").forEach(row=>{
          Array.from(row.cells).forEach((cell,index)=>{
            if(cell.hasAttribute("colspan"))return;
            const label=headers[index]|| (index===row.cells.length-1?"Actions":"Details");
            if(label&&!cell.dataset.label)cell.dataset.label=label;
          });
        });
      });
    };
    labelTables();
    const observer=new MutationObserver(()=>labelTables());
    observer.observe(root,{childList:true,subtree:true});
    return ()=>observer.disconnect();
  },[module,rows.length]);

  const sales = records("mberp_sales");
  const products = records("mberp_products");
  const branches = records("mberp_branches");
  const payments = records("mberp_payments");
  const activeSales = sales.filter(s=>!["cancelled","returned"].includes(String(s.status||"").toLowerCase()));
  const now = clockTime;
  const todayKey=pakistanDateKey(now);
  const currentMonthStart=todayKey.slice(0,7)+"-01";
  const previousMonthEnd=shiftPakistanDate(currentMonthStart,-1);
  const previousMonthStart=previousMonthEnd.slice(0,7)+"-01";
  const rangeStart=dashboardRange==="today"?todayKey:dashboardRange==="week"?shiftPakistanDate(todayKey,-6):dashboardRange==="lastMonth"?previousMonthStart:dashboardRange==="custom"?(customStart||currentMonthStart):currentMonthStart;
  const rangeEnd=dashboardRange==="lastMonth"?previousMonthEnd:dashboardRange==="custom"?(customEnd||todayKey):todayKey;
  const rangeIsValid=rangeStart<=rangeEnd;
  const monthSales = rangeIsValid?activeSales.filter(s=>{const day=pakistanDateKey(s.date);return day>=rangeStart&&day<=rangeEnd;}):[];
  const periodLabel=pakistanDateLabel(rangeStart,{day:"2-digit",month:"short",year:"numeric"})+" – "+pakistanDateLabel(rangeEnd,{day:"2-digit",month:"short",year:"numeric"});
  const allReturns = records("mberp_sales_returns");
  const legacyReturnBalanceApplied=(r:any)=>r.balanceApplied!==undefined&&r.balanceApplied!==null?amount(r.balanceApplied):r.creditAmount!==undefined&&r.creditAmount!==null?0:Math.max(0,amount(r.amount)-amount(r.refundAmount)-amount(r.cashRefund));
  const returnAppliedBySale = new Map<string,number>();
  for(const returned of allReturns){const saleId=String(returned.saleId||"");if(saleId)returnAppliedBySale.set(saleId,(returnAppliedBySale.get(saleId)||0)+legacyReturnBalanceApplied(returned));}
  const periodReturns = allReturns.filter((r:any)=>{const day=pakistanDateKey(r.date||r.createdAt);return rangeIsValid&&day>=rangeStart&&day<=rangeEnd;});
  const revenueSales = rangeIsValid?sales.filter(s=>String(s.status||"").toLowerCase()!=="cancelled"&&(()=>{const day=pakistanDateKey(s.date);return day>=rangeStart&&day<=rangeEnd;})()):[];
  const monthGrossSales = revenueSales.reduce((n,s)=>n+amount(s.total),0);
  const monthReturnCredits = periodReturns.reduce((n:number,r:any)=>n+amount(r.creditAmount??r.refund??r.amount),0);
  const monthTotal = Math.max(0,monthGrossSales-monthReturnCredits);
  const monthAdvanceApplied = payments.filter((p:any)=>String(p.type||"").toLowerCase()==="advance_applied").filter((p:any)=>{const day=pakistanDateKey(p.date||p.paidAt||p.createdAt);return day>=rangeStart&&day<=rangeEnd;}).reduce((n:number,p:any)=>n+amount(p.amount),0);
  const paidEventsBySale = new Map<string,number>();
  for(const payment of payments){const type=String(payment.type||"").toLowerCase();if(!payment.saleId||!(type==="sale_payment"||type==="advance_applied"||!type))continue;const key=String(payment.saleId);paidEventsBySale.set(key,(paidEventsBySale.get(key)||0)+amount(payment.amount));}
  const monthUnallocatedPaid = monthSales.reduce((n:number,s:any)=>n+Math.max(0,amount(s.paid)-(paidEventsBySale.get(String(s.id||""))||0)),0);
  // Count money collected when the payment actually happened, including later
  // collections against older invoices. Legacy invoices without a payment row
  // fall back to their saved cashReceived value so historical totals remain visible.
  const salePaymentRows = payments.filter((payment:any)=>{
    const type=String(payment.type||"").toLowerCase();
    return type==="sale_payment"||(!type&&Boolean(payment.saleId));
  });
  const paymentRowsInPeriod = salePaymentRows.filter((payment:any)=>{
    const day=pakistanDateKey(payment.date||payment.paidAt||payment.createdAt);
    return day>=rangeStart&&day<=rangeEnd;
  });
  const recordedPaymentsBySale = new Map<string,number>();
  for(const payment of salePaymentRows){
    const saleId=String(payment.saleId||"");
    if(saleId)recordedPaymentsBySale.set(saleId,(recordedPaymentsBySale.get(saleId)||0)+amount(payment.amount));
  }
  const legacyReceiptsInPeriod = monthSales.reduce((sum:number,sale:any)=>{
    const legacyUnrecorded=Math.max(0,amount(sale.cashReceived)-(recordedPaymentsBySale.get(String(sale.id||""))||0));
    return sum+legacyUnrecorded;
  },0);
  const periodRefundPayments = payments.filter((p:any)=>String(p.type||"").toLowerCase()==="sales_return_refund").filter((p:any)=>{const day=pakistanDateKey(p.date||p.paidAt||p.createdAt);return day>=rangeStart&&day<=rangeEnd;}).reduce((sum:number,p:any)=>sum+Math.max(0,amount(p.amount)-amount(p.reversedAmount)),0);
  const periodCashRefunds = periodReturns.reduce((sum:number,r:any)=>sum+amount(r.cashRefund),0);
  const monthCashReceived = paymentRowsInPeriod.reduce((sum:number,payment:any)=>sum+Math.max(0,amount(payment.amount)-amount(payment.reversedAmount)),0)+legacyReceiptsInPeriod-Math.max(periodRefundPayments,periodCashRefunds);
  const monthOutstanding = monthSales.reduce((sum,sale)=>sum+invoiceBalance(sale,returnAppliedBySale.get(String(sale.id||''))||0),0);
  // Historical invoice profit follows the current catalogue cost for each product.
  // Original invoice selling prices and quantities remain unchanged.
  const currentCostForItem = (it:any) => {
    const product=products.find((p:any)=>String(p.id)===String(it.productId));
    const cost=product?.cost;
    return cost!==undefined&&cost!==null&&Number.isFinite(Number(cost))?Number(cost):it.cost;
  };
  const profitEligibleSales = monthSales.filter(s=>!["cancelled","returned"].includes(String(s.status||"").toLowerCase()));
  const missingCostSales = profitEligibleSales.filter(s=>!(s.items||[]).every((it:any)=>currentCostForItem(it)!==undefined&&currentCostForItem(it)!==null&&Number.isFinite(Number(currentCostForItem(it)))));
  const invoiceGrossProfit = (sale:any)=>{
    const status=String(sale.status||"").toLowerCase();
    if(status==="cancelled"||status==="returned")return 0;
    const items=Array.isArray(sale.items)?sale.items:[];
    if(!items.every((it:any)=>currentCostForItem(it)!==undefined&&currentCostForItem(it)!==null&&Number.isFinite(Number(currentCostForItem(it)))))return null;
    const itemProfit=items.reduce((sum:number,it:any)=>sum+(amount(it.price)-amount(currentCostForItem(it)))*amount(it.qty),0);
    const saleReturns=allReturns.filter(r=>String(r.saleId)===String(sale.id));
    const returnProfit=saleReturns.reduce((sum:number,r:any)=>{
      const soldItem=items.find((it:any)=>String(it.productId)===String(r.productId));
      return sum+amount(r.data?.creditAmount??r.creditAmount??r.data?.refund??r.refund)-amount(soldItem?currentCostForItem(soldItem):0)*amount(r.data?.qty??r.qty);
    },0);
    return itemProfit-returnProfit;
  };
  const monthGrossProfit = missingCostSales.length===0
    ? profitEligibleSales.reduce((sum,s)=>sum+(invoiceGrossProfit(s)??0),0)
    : null;
  const monthExpenses = records("mberp_expenses").filter(e=>{const day=pakistanDateKey(e.date);return rangeIsValid&&day>=rangeStart&&day<=rangeEnd;}).reduce((sum,e)=>sum+amount(e.amount),0);
  const monthNetProfit = monthGrossProfit===null?null:monthGrossProfit-monthExpenses;
  // Current stock valuation uses current product cost, not historical COGS.
  const stockCostValue = products.reduce((sum,p)=>sum+Math.max(0,amount(p.qty))*Math.max(0,amount(p.cost)),0);
  const saleByIdForFinance = new Map(sales.map(s=>[String(s.id||""),s]));
  const branchPerformance = branches.filter(b=>b.active!==false).map(b=>{
    const branchId=String(b.id||"");
    const branchSales=monthSales.filter(s=>String(s.branchId||"")===branchId);
    const branchRevenueSales=revenueSales.filter(s=>String(s.branchId||"")===branchId);
    const branchReturnRows=periodReturns.filter((r:any)=>String(r.branchId||saleByIdForFinance.get(String(r.saleId||""))?.branchId||"")===branchId);
    const branchSalesNet=Math.max(0,branchRevenueSales.reduce((sum,s)=>sum+amount(s.total),0)-branchReturnRows.reduce((sum:number,r:any)=>sum+amount(r.creditAmount??r.refund??r.amount),0));
    const branchCollections=payments.filter((p:any)=>{
      const type=String(p.type||"").toLowerCase();
      if(!(type==="sale_payment"||(!type&&Boolean(p.saleId))))return false;
      const day=pakistanDateKey(p.date||p.paidAt||p.createdAt);
      const paymentBranch=String(p.branchId||saleByIdForFinance.get(String(p.saleId||""))?.branchId||"");
      return day>=rangeStart&&day<=rangeEnd&&paymentBranch===branchId;
    });
    const branchRefundPayments=payments.filter((p:any)=>String(p.type||"").toLowerCase()==="sales_return_refund"&&pakistanDateKey(p.date||p.paidAt||p.createdAt)>=rangeStart&&pakistanDateKey(p.date||p.paidAt||p.createdAt)<=rangeEnd&&String(p.branchId||saleByIdForFinance.get(String(p.saleId||""))?.branchId||"")===branchId).reduce((sum:number,p:any)=>sum+amount(p.amount),0);
    const branchCashRefunds=branchReturnRows.reduce((sum:number,r:any)=>sum+amount(r.cashRefund),0);
    const branchPaid=branchCollections.reduce((sum:number,p:any)=>sum+Math.max(0,amount(p.amount)-amount(p.reversedAmount)),0);
    const branchLegacyReceipts=branchSales.reduce((sum:number,s:any)=>sum+Math.max(0,amount(s.cashReceived)-(recordedPaymentsBySale.get(String(s.id||""))||0)),0);
    return {id:branchId,name:String(b.name||"Unnamed branch"),count:branchSales.length,sales:branchSalesNet,cash:branchPaid+branchLegacyReceipts-Math.max(branchRefundPayments,branchCashRefunds),due:branchSales.reduce((sum,s)=>sum+invoiceBalance(s,returnAppliedBySale.get(String(s.id||''))||0),0)};
  }).sort((a,b)=>b.sales-a.sales);
  const maxBranchSales=Math.max(1,...branchPerformance.map(b=>b.sales));
  const monthLabel=periodLabel;
  const outstanding = activeSales.reduce((n,s)=>n+invoiceBalance(s,returnAppliedBySale.get(String(s.id||''))||0),0);
  const lowStock = products.filter(p=>amount(p.qty)<=amount(p.alert ?? p.lowAt ?? 0));
  const expiryAlerts: any[] = scopedRows.filter(r=>r.collection==="mberp_stock_batches").map(r=>r.data).filter(b=>amount(b.remainingQty??b.qty)>0&&Boolean(b.expiryDate||b.expiry||b.expiresAt)).map(b=>{const expiryValue=b.expiryDate||b.expiry||b.expiresAt;const expiryKey=pakistanDateKey(expiryValue);const daysToExpiry=expiryKey?Math.round((new Date(expiryKey+"T12:00:00Z").getTime()-new Date(todayKey+"T12:00:00Z").getTime())/86400000):Number.POSITIVE_INFINITY;return {...b,expiryValue,daysToExpiry};}).filter(b=>Number.isFinite(b.daysToExpiry)&&b.daysToExpiry<=30).sort((a,b)=>a.daysToExpiry-b.daysToExpiry);
  const expiredBatchCount=expiryAlerts.filter(b=>b.daysToExpiry<0).length;const expiringWithin7DaysCount=expiryAlerts.filter(b=>b.daysToExpiry>=0&&b.daysToExpiry<=7).length;const expiring8To30DaysCount=expiryAlerts.filter(b=>b.daysToExpiry>7&&b.daysToExpiry<=30).length;
  const daily = Array.from({length:7},(_,i)=>{const key=shiftPakistanDate(todayKey,i-6);const total=activeSales.filter(s=>pakistanDateKey(s.date)===key).reduce((n,s)=>n+amount(s.total),0);return {key,label:pakistanDateLabel(key,{weekday:"short"}),total};});
  const maxDaily = Math.max(1,...daily.map(x=>x.total));
  const selectedDaySales=selectedActivityDate?activeSales.filter(s=>pakistanDateKey(s.date)===selectedActivityDate):[];
  const recent = [...activeSales].sort((a,b)=>new Date(b.date||0).getTime()-new Date(a.date||0).getTime()).slice(0,6);
  const moduleRows = COLLECTION[module] ? records(COLLECTION[module]!) : [];
  const filteredRows = moduleRows.filter(r=>JSON.stringify(r).toLowerCase().includes(query.toLowerCase()));
  const title = module==="outstanding"?"Outstanding balances":NAV.flatMap(g=>g.items).find(i=>i.id===module)?.label || "Overview";

  const activeUserId=session?.user.id || offlineUserId;
  const customBusinessLogoUrl=String(rows.find(r=>r.collection==="mberp_brand_settings"&&r.record_id==="default")?.data?.logoUrl||"").trim();
  const businessLogoUrl=customBusinessLogoUrl||(orgName.trim().toLowerCase()==="ihsan sweets & supplies"?BRAND_LOGO_URL:"");
   if(!session && !offlineMode) return <main className="login-page m-business-auth">
    <div className="login-art"><div className="login-brand"><div className="mbc-brand-mark">M</div><span>MY BUSINESS <b>CHOICE</b></span></div>
      <div className="art-copy"><span className="eyebrow">THE BUSINESS OPERATING PLATFORM</span><h1>Run your business.<br/><em>On your terms.</em></h1><p>Sales, stock, customers, purchasing, teams and financial control — together in one secure workspace.</p>
        <div className="mbc-feature-list"><span>✓ Point of sale & checkout</span><span>✓ Inventory & purchasing</span><span>✓ Customer and supplier ledgers</span><span>✓ Reports, branches & team access</span></div></div>
      <div className="art-foot">ONE PLATFORM · EVERY BUSINESS · YOUR DATA STAYS YOURS</div></div>
    <section className="login-side"><div className="login-form-wrap"><div className="mobile-brand mbc-mobile-brand"><div className="mbc-brand-mark">M</div><span>MY BUSINESS <b>CHOICE</b></span></div>
      <div className="form-kicker">{authMode==="signup"?"START YOUR WORKSPACE":"WELCOME BACK"}</div><h2>{authMode==="signup"?"Create your business account":"Sign in to your workspace"}</h2>
      <p className="muted">{authMode==="signup"?"Register your business to get a private workspace for your team and records.":"Access your business workspace securely."}</p>
      <form onSubmit={authMode==="signup"?registerBusiness:signIn} className="login-form">
        {authMode==="signup"&&<><label htmlFor="register-person">Your full name</label><input id="register-person" type="text" autoComplete="name" required minLength={2} placeholder="e.g. Ahmed Khan" value={registrationName} onChange={e=>setRegistrationName(e.target.value)}/><label htmlFor="register-business">Business name</label><input id="register-business" type="text" autoComplete="organization" required minLength={2} placeholder="e.g. ABC Traders" value={registrationBusiness} onChange={e=>setRegistrationBusiness(e.target.value)}/></>}
        <label htmlFor="login-email">Email address</label><input id="login-email" type="email" autoComplete="username" autoCapitalize="none" inputMode="email" required placeholder="you@company.com" value={email} onChange={e=>setEmail(e.target.value)}/>
        <label htmlFor="login-password">Password</label><input id="login-password" type="password" autoComplete={authMode==="signup"?"new-password":"current-password"} required minLength={authMode==="signup"?8:1} placeholder={authMode==="signup"?"At least 8 characters":"Enter your password"} value={password} onChange={e=>setPassword(e.target.value)}/>
        <TurnstileCaptcha key={captchaResetKey} siteKey={turnstileSiteKey} onToken={setCaptchaToken}/>
        {error&&<div className="error-box" role="alert">{error}</div>}{resetNotice&&<div className="pos-success" role="status">{resetNotice}</div>}
        <button className="primary-btn" disabled={busy}>{busy?(authMode==="signup"?"Creating workspace…":"Signing in…"):(authMode==="signup"?"Create my business workspace":"Sign in securely")} <span>→</span></button>
        {authMode==="signin"&&<button type="button" className="login-reset-link" disabled={busy} onClick={sendPasswordReset}>Forgot password? Send a reset link</button>}
      </form>
      <div className="mbc-auth-switch">{authMode==="signup"?"Already have an account?":"New to My Business Choice?"} <button type="button" disabled={busy} onClick={()=>{setAuthMode(authMode==="signup"?"signin":"signup");setError("");setResetNotice("");setCaptchaToken("");setCaptchaResetKey(value=>value+1);}}>{authMode==="signup"?"Sign in":"Create a business account"}</button></div>
      <div className="login-security"><span>⌑</span> Secure sign-in · Each business has a separate private workspace</div>
      <div className="login-help">Your business data is isolated from every other registered business. Existing Ihsan Sweets & Supplies records remain in their own workspace.</div>
    </div><div className="login-bottom">© {new Date().getFullYear()} My Business Choice · Business management, made clear</div></section></main>;

  return <main className={"app-shell "+(mobileNav?"mobile-nav-open":"")}>
    <aside className={"sidebar "+(mobileNav?"sidebar-open":"")}><div className="side-brand">{businessLogoUrl?<img className="brand-mark" src={businessLogoUrl} alt={orgName+" logo"}/>:<div className="brand-mark" aria-label={orgName} style={{display:"grid",placeItems:"center",fontSize:19,fontWeight:900,color:"#0F2D4A",background:"#EAF0F6",borderRadius:10}}>{orgName.split(/\s+/).slice(0,2).map(part=>part[0]).join("").toUpperCase()}</div>}<button className="mobile-close" onClick={()=>setMobileNav(false)}>×</button></div>
      <div className="workspace-switch"><span className="workspace-dot"></span><div><small>WORKSPACE</small><strong>{orgName}</strong></div><span className="switch-caret">⌄</span></div>
      <nav>{visibleNav.map(group=><div className="nav-group" key={group.group}><div className="nav-caption">{group.group}</div>{group.items.map(item=><button key={item.id} className={"nav-item "+(module===item.id?"active":"")} onClick={()=>{if(item.id==="sales")setSalesStartTab("new");setModule(item.id);setMobileNav(false);setQuery("");}}><span className="nav-icon">{item.icon}</span><span>{item.label}</span>{item.id==="sales"&&<small className="nav-tag">POS</small>}</button>)}</div>)}</nav>
      <div className="sidebar-bottom"><div className="sync-state"><span className={offlineMode?"sync-dot sync-dot-offline":"sync-dot"}></span><div><b>{offlineMode?"Offline mode":"Cloud connected"}</b><small>{offlineMode?"Pending sales sync when online":"Supabase live data"}</small></div></div><div className="user-card"><div className="avatar">{(userEmail[0]||"E").toUpperCase()}</div><div className="user-meta"><b>{String(session?.user.user_metadata?.username||userEmail.split("@")[0]||"Team member")}</b><small>{role||"Staff"}</small></div><button title="Sign out" onClick={signOut}>↗</button></div></div>
    </aside>
    {mobileNav&&<button className="mobile-scrim" onClick={()=>setMobileNav(false)} aria-label="Close navigation"/>}
    <section className="main-area"><header className="topbar"><div className="top-left"><button className="hamburger" onClick={()=>setMobileNav(true)}>☰</button><div className="crumb">Workspace <span>/</span> <b>{title}</b></div></div><div className="top-actions"><div className="live-pill"><span></span> {offlineMode?"Saved offline data":"Live data"}</div>{role==="owner"&&branches.length>0&&<label className="branch-selector"><span>Branch view</span><select className="branch-selector-select" aria-label="Select branch view" value={ownerBranchId} onChange={e=>{setOwnerBranchId(e.target.value);setSelectedActivityDate("");}}><option value="all">All branches</option>{branches.filter((b:any)=>b.active!==false).map((b:any)=><option key={String(b.id||b.branchId)} value={String(b.id||b.branchId)}>{b.name||"Unnamed branch"}</option>)}</select></label>}<div className="top-date">{now.toLocaleDateString("en-PK",{timeZone:"Asia/Karachi",weekday:"short",day:"2-digit",month:"short",year:"numeric"})} <b className="digital-clock">{now.toLocaleTimeString("en-PK",{timeZone:"Asia/Karachi",hour12:true})}</b></div><div style={{position:"relative"}}>
        <button type="button" className="top-avatar profile-trigger" title="Open your profile" aria-label="Open user profile" aria-expanded={profileOpen} onClick={()=>{setProfileOpen(v=>!v);setPasswordPanelOpen(false);setPasswordMessage("");}}>{(session?.user.user_metadata?.avatar_url||session?.user.user_metadata?.picture)?<img className="profile-trigger-image" src={String(session.user.user_metadata.avatar_url||session.user.user_metadata.picture)} alt=""/>:<span className="profile-trigger-initial">{(String(session?.user.user_metadata?.full_name||session?.user.user_metadata?.name||session?.user.user_metadata?.username||userEmail[0]||"E").trim()[0]||"E").toUpperCase()}</span>}<span className="profile-trigger-status" aria-hidden="true"/></button>
        {profileOpen&&<><button aria-label="Close account menu" onClick={()=>setProfileOpen(false)} style={{position:"fixed",inset:0,zIndex:40,background:"transparent",border:0,cursor:"default"}}/><section role="dialog" aria-label="Account menu" style={{position:"absolute",right:0,top:"calc(100% + 12px)",width:"min(340px, calc(100vw - 32px))",maxHeight:"min(78vh,680px)",overflowY:"auto",zIndex:41,background:"#fff",border:"1px solid #e8e3d9",borderRadius:18,boxShadow:"0 18px 55px rgba(24,35,49,.18)",padding:16,color:"#253044"}}>
          <div style={{display:"flex",alignItems:"center",gap:12,paddingBottom:14,borderBottom:"1px solid #eee9df"}}><div className="profile-menu-avatar">{(session?.user.user_metadata?.avatar_url||session?.user.user_metadata?.picture)?<img src={String(session.user.user_metadata.avatar_url||session.user.user_metadata.picture)} alt=""/>:<span>{(String(session?.user.user_metadata?.full_name||session?.user.user_metadata?.name||session?.user.user_metadata?.username||userEmail[0]||"E").trim()[0]||"E").toUpperCase()}</span>}</div><div style={{minWidth:0}}><b style={{display:"block",fontSize:15}}>{session?.user.user_metadata?.username||session?.user.user_metadata?.full_name||session?.user.user_metadata?.name||userEmail.split("@")[0]||"Team member"}</b><small style={{display:"block",color:"#697586",overflowWrap:"anywhere"}}>{userEmail||"Offline profile"}</small><small style={{display:"block",color:"#9a7b3c",fontWeight:700,textTransform:"capitalize",marginTop:3}}>{role||"Staff"} account</small></div></div>{role==="owner"&&<div style={{padding:"12px 0",borderBottom:"1px solid #eee9df",display:"grid",gap:7}}><b style={{fontSize:13}}>Owner account name</b>{accountNameEditing?<><input aria-label="Owner account name" value={accountUsername} onChange={e=>setAccountUsername(e.target.value)} maxLength={32} placeholder="e.g. etihadgrocery" style={{width:"100%",padding:10,border:"1px solid #d9d5cb",borderRadius:8,color:"#253044"}}/><div style={{display:"flex",gap:7}}><button className="primary-btn" disabled={accountNameBusy} onClick={saveAccountUsername}>{accountNameBusy?"Saving…":"Save name"}</button><button className="outline-btn" onClick={()=>{setAccountNameEditing(false);setAccountUsername(String(session?.user.user_metadata?.username||userEmail.split("@")[0]||""));}}>Cancel</button></div></>:<button className="outline-btn" style={{justifyContent:"space-between"}} onClick={()=>{setAccountNameMessage("");setAccountNameEditing(true);}}><span>{session?.user.user_metadata?.username||userEmail.split("@")[0]||"Owner"}</span><span>Edit</span></button>}{accountNameMessage&&<small role="status" style={{color:accountNameMessage.includes("updated")?"#23734e":"#a33b35"}}>{accountNameMessage}</small>}<small style={{fontSize:11,color:"#697586"}}>This changes the name shown in the app. Your sign-in email stays the same.</small></div>}
          <div style={{padding:"13px 0",borderBottom:"1px solid #eee9df"}}><b style={{fontSize:13}}>{role==="owner"?"Branch access":"Assigned branch"}</b>{(()=>{const assigned=branches.filter((b:any)=>branchIds.includes(String(b.id||b.branchId||"")));const allActive=branches.filter((b:any)=>b.active!==false);if(role==="owner")return <div style={{fontSize:13,color:"#596579",marginTop:5,lineHeight:1.55}}><b style={{color:"#23734e"}}>All branches · Owner access</b><div>{allActive.length} active · {branches.length-allActive.length} inactive · {branches.length} total</div>{allActive.length>0&&<div style={{display:"flex",flexWrap:"wrap",gap:5,marginTop:7}}>{allActive.map((b:any)=><span key={String(b.id||b.branchId||b.name)} style={{padding:"4px 8px",borderRadius:20,background:"#f3f0e8",color:"#4e493d",fontSize:11,fontWeight:650}}>{b.name||"Unnamed branch"}</span>)}</div>}</div>;const current=assigned[0];return <div style={{fontSize:13,color:"#596579",marginTop:5,lineHeight:1.55}}><b style={{color:"#253044"}}>{current?.name||"No branch assigned"}</b>{current?.phone||current?.contactPhone?<div>Phone: {current.phone||current.contactPhone}</div>:null}{current?.address?<div>Address: {current.address}</div>:null}{assigned.length>1?<div>{assigned.length} assigned branches</div>:null}</div>;})()}</div>
          <div style={{padding:"13px 0",borderBottom:"1px solid #eee9df"}}><b style={{fontSize:13}}>Business details</b>{(()=>{const brand=rows.find(r=>r.collection==="mberp_brand_settings")?.data||{};return <div style={{fontSize:13,color:"#596579",marginTop:5,lineHeight:1.55}}><b style={{color:"#253044"}}>{orgName}</b>{(brand.phone||brand.companyPhone||brand.contactPhone)?<div>Phone: {brand.phone||brand.companyPhone||brand.contactPhone}</div>:null}{(brand.address||brand.companyAddress)?<div>Address: {brand.address||brand.companyAddress}</div>:null}{brand.email||brand.companyEmail?<div>Email: {brand.email||brand.companyEmail}</div>:null}{!(brand.phone||brand.companyPhone||brand.contactPhone||brand.address||brand.companyAddress||brand.email||brand.companyEmail)&&<div>Manage company contact information in Settings.</div>}</div>;})()}</div>
          <div style={{display:"grid",gap:7,paddingTop:12}}><button className="outline-btn" style={{width:"100%",justifyContent:"flex-start"}} onClick={()=>{setModule("settings");setProfileOpen(false);}}>⚙ <span>Settings & preferences</span></button>{role==="owner"&&<><button className="outline-btn" style={{width:"100%",justifyContent:"flex-start"}} onClick={()=>{setModule("branches");setProfileOpen(false);}}>⌖ <span>Manage branches</span></button><button className="outline-btn" style={{width:"100%",justifyContent:"flex-start"}} onClick={()=>{setModule("employees");setProfileOpen(false);}}>♙ <span>Team & access control</span></button></>}<button className="outline-btn" style={{width:"100%",justifyContent:"flex-start"}} onClick={()=>{setProfileOpen(false);if(activeUserId)void loadBusiness(activeUserId);}}>↻ <span>Refresh account data</span></button><button className="outline-btn" style={{width:"100%",justifyContent:"flex-start"}} onClick={()=>setPasswordPanelOpen(v=>!v)}>♢ <span>Change password & security</span></button>
          {passwordPanelOpen&&<div style={{background:"#f8f7f3",borderRadius:12,padding:11,display:"grid",gap:8}}><label style={{fontSize:12,fontWeight:700}}>New password<input type="password" autoComplete="new-password" value={newPassword} onChange={e=>setNewPassword(e.target.value)} placeholder="At least 8 characters" style={{display:"block",width:"100%",marginTop:5,padding:10,border:"1px solid #d9d5cb",borderRadius:8,background:"#fff",color:"#253044"}}/></label><label style={{fontSize:12,fontWeight:700}}>Confirm new password<input type="password" autoComplete="new-password" value={confirmNewPassword} onChange={e=>setConfirmNewPassword(e.target.value)} placeholder="Re-enter password" style={{display:"block",width:"100%",marginTop:5,padding:10,border:"1px solid #d9d5cb",borderRadius:8,background:"#fff",color:"#253044"}}/></label><button className="primary-btn" disabled={passwordBusy||!newPassword||!confirmNewPassword} onClick={changePassword}>{passwordBusy?"Updating…":"Update password"}</button>{passwordMessage&&<small role="status" style={{color:passwordMessage.includes("successfully")?"#23734e":"#a33b35"}}>{passwordMessage}</small>}</div>}
          <button className="outline-btn" style={{width:"100%",justifyContent:"flex-start",borderColor:"#e8d8b5"}} onClick={signOut}>⇄ <span>Switch account</span></button><button className="danger-btn" style={{width:"100%"}} onClick={signOut}>↗ Log out</button><small style={{color:"#7b8491",fontSize:11,lineHeight:1.4}}>Switch account securely signs out this session and returns to the login screen. Sign in with another authorized account.</small></div>
        </section></>}
      </div></div></header>
      <div className="page-content">
        {offlineMode&&<div className="offline-mode-banner" role="status">OFFLINE MODE · All sections are available using this device’s last saved business records. Some changes still need an internet connection and will not be posted until synced.</div>}
        {error&&<div className={offlineMode?"offline-mode-notice":"notice-error"}>{error}</div>}
        {module==="reports"?<ReportsWorkspace rows={scopedRows}/>:module==="sync"?<section style={{display:"grid",gap:18}}><div className="welcome-row"><div><div className="section-kicker">DATA PROTECTION</div><h1>Sync monitor</h1><p>Monitor pending sales and offline changes. Your existing device records are preserved.</p></div><button className="primary-btn" onClick={()=>runSafeSync()} disabled={syncBusy||!syncOnline}>{syncBusy?"Synchronising…":"↻ Sync now"}</button></div><section className="panel" style={{padding:22,display:"grid",gap:16}}><div style={{display:"flex",alignItems:"center",gap:10}}><span style={{width:11,height:11,borderRadius:20,background:syncOnline?"#168653":"#c47b27"}}/><div><b>{syncOnline?"Internet connection available":"Offline — records saved on this device"}</b><div style={{color:"#667085",fontSize:13,marginTop:4}}>{offlineMode?"Using your encrypted offline workspace":"Cloud sync can run when a connection is available"}</div></div></div><div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(170px,1fr))",gap:12}}><div style={{padding:16,border:"1px solid #e7eaf0",borderRadius:12}}><small style={{color:"#687386"}}>Pending sales</small><h2 style={{fontSize:30,margin:"6px 0"}}>{pendingSalesCount}</h2><small style={{color:pendingSalesFailed?"#b45309":"#687386"}}>{pendingSalesFailed} need attention</small></div><div style={{padding:16,border:"1px solid #e7eaf0",borderRadius:12}}><small style={{color:"#687386"}}>Pending offline changes</small><h2 style={{fontSize:30,margin:"6px 0"}}>{pendingChangesCount}</h2><small style={{color:"#687386"}}>Product and business record updates</small></div><div style={{padding:16,border:"1px solid #e7eaf0",borderRadius:12}}><small style={{color:"#687386"}}>Last successful sync</small><h2 style={{fontSize:17,margin:"12px 0"}}>{lastSyncAt?new Date(lastSyncAt).toLocaleString("en-PK"):"Not recorded in this session"}</h2><small style={{color:"#687386"}}>No local records are deleted by this screen</small></div></div>{syncMessage&&<div role="status" style={{padding:13,borderRadius:10,background:"#f4f7fb",color:"#26364d"}}>{syncMessage}</div>}<div style={{fontSize:13,color:"#667085",lineHeight:1.7}}>The POS also retries pending sales when it is open and the connection returns. Use <b>Sync now</b> to process queued records from this screen. Failed records stay on this device for review; they are not silently discarded.</div></section></section>:module==="overview"?<><div className="welcome-row dashboard-welcome-row"><div><div className="section-kicker">BUSINESS OVERVIEW</div><h1>Good {Number(new Intl.DateTimeFormat("en-GB",{timeZone:"Asia/Karachi",hour:"2-digit",hourCycle:"h23"}).format(now))<12?"morning":Number(new Intl.DateTimeFormat("en-GB",{timeZone:"Asia/Karachi",hour:"2-digit",hourCycle:"h23"}).format(now))<18?"afternoon":"evening"} <span>👋</span></h1><p>Here’s what’s happening across {orgName} today.</p><div className="dashboard-hero-meta"><span className={offlineMode?"offline":"online"}>{offlineMode?"OFFLINE SNAPSHOT":"BUSINESS WORKSPACE"}</span><span>{pakistanDateLabel(todayKey,{weekday:"long",day:"2-digit",month:"long",year:"numeric"})}</span></div></div><button className="outline-btn dashboard-refresh-btn" onClick={()=>activeUserId&&loadBusiness(activeUserId)}>↻ <span>Refresh data</span></button></div>
          {loading?<div className="loading-panel">Loading your live business data…</div>:<><section className="dashboard-range-toolbar"><div className="dashboard-range-heading"><b>REPORT PERIOD</b><span>{periodLabel}</span></div><div className="dashboard-range-controls"><button type="button" className={dashboardRange==="today"?"active":""} onClick={()=>setDashboardRange("today")}>Today</button><button type="button" className={dashboardRange==="week"?"active":""} onClick={()=>setDashboardRange("week")}>7 days</button><button type="button" className={dashboardRange==="month"?"active":""} onClick={()=>setDashboardRange("month")}>This month</button><button type="button" className={dashboardRange==="lastMonth"?"active":""} onClick={()=>setDashboardRange("lastMonth")}>Last month</button><button type="button" className={dashboardRange==="custom"?"active":""} onClick={()=>setDashboardRange("custom")}>Custom</button></div>{dashboardRange==="custom"&&<div className="dashboard-custom-dates"><label>From <input type="date" value={customStart||currentMonthStart} onChange={e=>setCustomStart(e.target.value)}/></label><label>To <input type="date" value={customEnd||todayKey} onChange={e=>setCustomEnd(e.target.value)}/></label></div>}{!rangeIsValid&&<p className="dashboard-range-error">Start date must be on or before end date.</p>}</section><div className="dashboard-section-heading"><div><span>PERFORMANCE SNAPSHOT</span><p>Key business figures for the selected period</p></div><small>Tap any card to open details</small></div><div className="metrics-grid"><Metric label="Sales in period" value={money(monthTotal)} icon="↗" tone="gold" note={monthSales.length+" recorded invoices · including tax"} onClick={()=>{setSalesStartTab("history");setModule("sales");setQuery("");}}/><Metric label="Payments received in period" value={money(monthCashReceived)} icon="＄" tone="green" note="Recorded customer payments collected during this period" onClick={()=>{setModule("payments");setQuery("");}}/><Metric label="Customer advances applied" value={money(monthAdvanceApplied)} icon="↗" tone="blue" note="Existing customer credit used to settle invoices; not new cash" onClick={()=>{setModule("payments");setQuery("");}}/><Metric label="Legacy / unallocated paid" value={money(monthUnallocatedPaid)} icon="!" tone={monthUnallocatedPaid>0?"blue":"green"} note="Invoice amounts marked paid without a matching payment or advance record" onClick={()=>{setModule("reports");setQuery("");}}/><Metric label="Gross profit in period" value={monthGrossProfit===null?"Incomplete":money(monthGrossProfit)} icon="◈" tone={monthGrossProfit===null?"blue":"green"} note={monthGrossProfit===null?missingCostSales.length+" invoices need saved item cost":"Invoice profit after recorded returns · saved item costs only"} onClick={()=>{setSalesStartTab("history");setModule("sales");setQuery("");}}/><Metric label="Net profit in period" value={monthNetProfit===null?"Incomplete":money(monthNetProfit)} icon="↗" tone={monthNetProfit===null?"blue":monthNetProfit>=0?"green":"blue"} note={monthNetProfit===null?"Cannot verify until item costs are available":"Gross profit less recorded operating expenses"} onClick={()=>{setModule("expenses");setQuery("");}}/><Metric label="Outstanding balance" value={money(outstanding)} icon="◷" tone="blue" note="Across active recorded invoices" onClick={()=>{setModule("outstanding");setQuery("");}}/><Metric label="Dues on period invoices" value={money(monthOutstanding)} icon="◷" tone="blue" note="Unpaid balance on invoices in this period" onClick={()=>{setModule("outstanding");setQuery("");}}/><Metric label="Stock cost value" value={money(stockCostValue)} icon="▤" tone="violet" note="Current on-hand qty × current product cost" onClick={()=>{setModule("stockvalue");setQuery("");}}/><Metric label="Active branches" value={String(branches.filter(b=>b.active!==false).length)} icon="⌖" tone="green" note={branches.length+" total branches"} onClick={()=>{setModule("branches");setQuery("");}}/></div>
          <div className="dashboard-grid"><section className="panel chart-panel"><div className="panel-head"><div><h3>Sales activity</h3><p>Daily invoice totals · last 7 days</p></div><span className="panel-badge">THIS WEEK</span></div><div className="chart-total">{money(daily.reduce((n,d)=>n+d.total,0))}<small>Recorded sales</small></div><div className="bar-chart">{daily.map(d=>{const key=d.key;return <button type="button" className={"bar-col bar-select "+(selectedActivityDate===key?"active":"")} key={key} onClick={()=>setSelectedActivityDate(selectedActivityDate===key?"":key)} title={"View sales for "+pakistanDateLabel(key,{day:"2-digit",month:"short",year:"numeric"})+" · "+money(d.total)}><div className="bar-track"><div className="bar-fill" style={{height:Math.max(4,d.total/maxDaily*100)+"%"}}></div></div><small>{d.label}</small></button>;})}</div>{selectedActivityDate&&<div className="activity-drilldown"><div className="panel-head"><div><h4>Sales on {pakistanDateLabel(selectedActivityDate,{day:"2-digit",month:"short",year:"numeric"})}</h4><p>{selectedDaySales.length} invoices · {money(selectedDaySales.reduce((sum,s)=>sum+amount(s.total),0))}</p></div><button className="text-action" onClick={()=>setSelectedActivityDate("")}>Close</button></div>{selectedDaySales.map((s,i)=><div className="activity-sale-row" key={s.id||i}><span><b>{s.invoiceNo||"Invoice"}</b><small>{s.customerName||"Walk-in"} · {s.branchName||"—"} · {s.date?new Date(s.date).toLocaleTimeString("en-PK",{timeZone:"Asia/Karachi"}):"—"}</small></span><strong>{money(amount(s.total))}</strong></div>)}{!selectedDaySales.length&&<div className="empty-inline">No sales were recorded on this date.</div>}</div>}</section>
          <section className="panel stock-panel"><div className="panel-head"><div><h3>Stock attention</h3><p>Low stock and batches expiring within 30 days</p></div><button className="text-action" onClick={()=>setModule("products")}>View stock →</button></div><div className="stock-summary"><div className="stock-number">{(lowStock.length+expiryAlerts.length).toString().padStart(2,"0")}</div><div><b>{lowStock.length||expiryAlerts.length?"Needs a look":"All clear"}</b><small>{lowStock.length||expiryAlerts.length?`${lowStock.length} low-stock items · ${expiredBatchCount} expired · ${expiringWithin7DaysCount} due within 7 days · ${expiring8To30DaysCount} due in 8–30 days`:"No low-stock or near-expiry batches currently need attention"}</small></div></div><div className="stock-list">{lowStock.slice(0,3).map((p,i)=><div className="stock-row" key={p.id||i}><span className="stock-avatar">{String(p.name||"P").slice(0,1).toUpperCase()}</span><div className="stock-name"><b>{p.name||"Unnamed product"}</b><small>Low stock · {p.sku||"No SKU"}</small></div><span className="stock-qty">{amount(p.qty)} <small>{p.unit||"units"}</small></span></div>)}{expiryAlerts.slice(0,4).map((b,i)=><div className="stock-row expiry-attention" key={String((b as any).id||(b as any).batchNo||i)}><span className="stock-avatar">!</span><div className="stock-name"><b>{b.productName||b.name||"Product batch"}</b><small>{(b as any).batchNo||"Batch"} · {b.daysToExpiry<0?"Expired":b.daysToExpiry===0?"Expires today":"Expires in "+b.daysToExpiry+" days"}</small></div><span className="stock-qty">{amount(b.remainingQty??b.qty)} <small>{b.unit||"units"}</small></span></div>)}{!lowStock.length&&!expiryAlerts.length&&<div className="empty-inline">No low-stock or near-expiry batches currently need attention.</div>}</div></section></div>
          <section className="panel branch-performance-panel"><div className="panel-head"><div><h3>Branch performance</h3><p>Sales, cash received and customer dues · {monthLabel}</p></div><span className="panel-badge">{branchPerformance.length} BRANCHES</span></div>{branchPerformance.length?<div className="branch-performance-list">{branchPerformance.map((b,i)=><div className="branch-performance-row" key={b.id||b.name}><div className="branch-performance-main"><div className="branch-performance-name"><span className="branch-rank">{i+1}</span><b>{b.name}</b><small>{b.count} invoices</small></div><strong>{money(b.sales)}</strong></div><div className="branch-performance-track"><span style={{width:(b.sales/maxBranchSales*100)+"%"}}/></div><div className="branch-performance-meta"><span>Payments received <b>{money(b.cash)}</b></span><span>Customer dues <b>{money(b.due)}</b></span></div></div>)}</div>:<div className="empty-inline">No active branches are available for this account.</div>}</section>
          <section className="panel recent-panel"><div className="panel-head"><div><h3>Recent sales</h3><p>Latest recorded invoices from your business</p></div><button className="text-action" onClick={()=>{setSalesStartTab("history");setModule("sales");}}>All sales →</button></div><div className="table-wrap"><table><thead><tr><th>INVOICE</th><th>CUSTOMER</th><th>DATE</th><th>PAYMENT STATUS</th><th className="align-right">TOTAL</th></tr></thead><tbody>{recent.map((s,i)=><tr key={s.id||i}><td><b className="invoice-id">{s.invoiceNo||"Invoice"}</b></td><td>{s.customerName||"Walk-in Customer"}</td><td>{dateLabel(s.date)}</td><td><span className={"status "+(amount(s.balance)>0?"pending":"paid")}>{amount(s.balance)>0?"Balance due":"Settled"}</span></td><td className="align-right amount-cell">{money(amount(s.total))}</td></tr>)}{!recent.length&&<tr><td colSpan={5} className="empty-cell">No sales have been recorded yet.</td></tr>}</tbody></table></div></section></>}</>
        :<><div className="welcome-row"><div><div className="section-kicker">{orgName.toUpperCase()} / WORKSPACE</div><h1>{title}</h1><p>{offlineMode?"Create POS sales from the last saved catalogue. Sales remain pending until cloud synchronisation.":module==="sales"?"Create sales, manage invoice history, restore open orders and convert quotations.":module==="employees"?"Employee profiles, attendance, leave and payroll records.":"Browse your existing business records securely."}</p></div>{COLLECTION[module]&&<span className="record-count">{moduleRows.length} records</span>}</div>
          {module==="stockvalue" ? <StockValueWorkspace rows={scopedRows}/> : module==="outstanding" ? <OutstandingWorkspace rows={scopedRows}/> : module==="cashregister" ? <CashRegisterWorkspace orgId={orgId} userId={activeUserId} cashier={userEmail||activeUserId} role={role} branchIds={branchIds} rows={scopedRows} onSaved={()=>loadBusiness(activeUserId)}/> : module==="sales" ? <POSWorkspace key={salesStartTab+":"+ownerBranchId} initialTab={salesStartTab} orgId={orgId} userId={activeUserId} cashier={userEmail || activeUserId} role={role} branchIds={branchIds} rows={scopedRows} onSaved={()=>loadBusiness(activeUserId)} onModuleChange={setModule} onExit={signOut} accountName={accountUsername}/> : module==="products" ? <><ProductManager orgId={orgId} userId={activeUserId} role={role} branchIds={branchIds} rows={scopedRows} allRows={rows} selectedBranchId={ownerBranchId==="all"?"":ownerBranchId} onSaved={()=>loadBusiness(activeUserId)} onSectionChange={setProductSection}/>{productSection==="transfer"&&<TransferWorkspace orgId={orgId} userId={activeUserId} role={role} branchIds={branchIds} rows={scopedRows} onSaved={()=>loadBusiness(activeUserId)}/>}</> : module==="customers" ? <CustomerWorkspace orgId={orgId} userId={activeUserId} role={role} branchIds={branchIds} rows={scopedRows} onSaved={()=>loadBusiness(activeUserId)}/> : module==="transfers" ? <TransferWorkspace orgId={orgId} userId={activeUserId} role={role} branchIds={branchIds} rows={scopedRows} onSaved={()=>loadBusiness(activeUserId)}/> : module==="payments" ? <PaymentWorkspace orgId={orgId} userId={activeUserId} role={role} branchIds={branchIds} rows={scopedRows} onSaved={()=>loadBusiness(activeUserId)}/> : module==="returns" ? <ReturnsWorkspace orgId={orgId} userId={activeUserId} role={role} branchIds={branchIds} rows={scopedRows} onSaved={()=>loadBusiness(activeUserId)}/> : module==="purchases" ? <PurchaseWorkspace orgId={orgId} userId={activeUserId} role={role} branchIds={branchIds} rows={scopedRows} onSaved={()=>loadBusiness(activeUserId)}/> : module==="suppliers" ? <SupplierWorkspace orgId={orgId} userId={activeUserId} role={role} branchIds={branchIds} rows={scopedRows} onSaved={()=>loadBusiness(activeUserId)}/> : module==="expenses" ? <ExpenseWorkspace orgId={orgId} userId={activeUserId} role={role} branchIds={branchIds} rows={scopedRows} onSaved={()=>loadBusiness(activeUserId)}/> : module==="branches" ? <BranchWorkspace orgId={orgId} userId={activeUserId} role={role} branchIds={branchIds} rows={scopedRows} onSaved={()=>loadBusiness(activeUserId)}/> : module==="employees" ? <PeopleWorkspace orgId={orgId} userId={activeUserId} role={role} rows={scopedRows} onRefresh={()=>loadBusiness(activeUserId)}/> : module==="settings" ? <SettingsWorkspace rows={scopedRows} orgName={orgName} orgId={orgId} userId={activeUserId} role={role} onRefresh={()=>loadBusiness(activeUserId)}/> : module==="recyclebin" ? <RecycleBinWorkspace orgId={orgId} userId={activeUserId} role={role} branchIds={branchIds} rows={scopedRows} onSaved={()=>loadBusiness(activeUserId)}/> : COLLECTION[module]?<section className="panel data-panel"><div className="data-toolbar"><div><h3>{title}</h3><p>Live records from your business workspace</p></div><input className="search-input" placeholder="Search records…" value={query} onChange={e=>setQuery(e.target.value)}/></div><div className="table-wrap"><table><thead><tr>{(module==="payments"?["RECEIPT","CUSTOMER","DATE","METHOD","AMOUNT"]:module==="transfers"?["TRANSFER","PRODUCT","FROM","TO","QUANTITY"]:["RECORD","DETAILS","DATE"]).map(h=><th key={h}>{h}</th>)}</tr></thead><tbody>{filteredRows.map((r,i)=><RecordTableRow key={r.id||r.invoiceNo||r.sku||i} module={module} row={r}/>) }{!filteredRows.length&&<tr><td colSpan={6} className="empty-cell">{query?"No matching records.":"No records in this section yet."}</td></tr>}</tbody></table></div></section>:<section className="module-placeholder"><div className="placeholder-icon">▤</div><div className="section-kicker">MODULE FOUNDATION</div><h2>{title} workspace</h2><p>This section is part of My Business Choice. Your business data and permission model remain isolated in this workspace. The full create, edit and approval workflows are being implemented in the next development stage.</p><div className="placeholder-chips"><span>Existing Supabase</span><span>Role-aware access</span><span>Responsive workspace</span></div></section>}</>}
      </div><footer className="app-footer"><span>{orgName.toUpperCase()}</span><span>Private business workspace · Powered by My Business Choice</span></footer>
    </section>
  </main>;
}

function Metric({label,value,icon,tone,note,onClick}:{label:string;value:string;icon:string;tone:string;note:string;onClick:()=>void}) {
  return <button type="button" className="metric-card metric-card-button" onClick={onClick} aria-label={label+": "+value+". Open related records."}><div className="metric-top"><span>{label}</span><span className={"metric-icon "+tone}>{icon}</span></div><strong>{value}</strong><small>{note}</small><span className="metric-open-hint">Open records →</span></button>;
}
function RecordTableRow({module,row:r}:{module:ModuleKey;row:Record<string,any>}) {
  if(module==="sales") return <tr><td><b className="invoice-id">{r.invoiceNo||"—"}</b></td><td>{r.customerName||"Walk-in Customer"}</td><td>{dateLabel(r.date)}</td><td>{money(amount(r.total))}</td><td>{money(amount(r.paid))}</td><td>{money(amount(r.balance))}</td></tr>;
  if(module==="products") return <tr><td><b>{r.name||"—"}</b></td><td>{r.sku||"—"}</td><td>{r.category||"—"}</td><td>{amount(r.qty)} {r.unit||""}</td><td>{money(amount(r.cost))}</td><td>{money(amount(r.price))}</td></tr>;
  if(module==="branches") return <tr><td><b>{r.name||"—"}</b></td><td>{r.code||"—"}</td><td>{r.address||"—"}</td><td><span className={"status "+(r.active===false?"pending":"paid")}>{r.active===false?"Inactive":"Active"}</span></td></tr>;
  if(module==="payments") return <tr><td><b>{r.receiptNo||r.invoiceNo||"—"}</b></td><td>{r.customerName||"—"}</td><td>{dateLabel(r.date)}</td><td>{r.method||"—"}</td><td>{money(amount(r.amount))}</td></tr>;
  if(module==="transfers") return <tr><td><b>{r.transferNo||"—"}</b></td><td>{r.productName||"—"}</td><td>{r.fromBranchName||"—"}</td><td>{r.toBranchName||"—"}</td><td>{amount(r.qty)}</td></tr>;
  return <tr><td><b>{r.name||r.id||"—"}</b></td><td>—</td><td>{dateLabel(r.date)}</td></tr>;
}


function OutstandingWorkspace({rows}:{rows:RecordRow[]}) {
  const [search,setSearch]=useState("");
  const sales=rows.filter(r=>r.collection==="mberp_sales").map(r=>r.data||{}).filter(s=>!["cancelled","returned"].includes(String(s.status||"").toLowerCase()));
  const payments=rows.filter(r=>r.collection==="mberp_payments").map(r=>r.data||{});
  const returns=rows.filter(r=>r.collection==="mberp_sales_returns").map(r=>r.data||{});
  const returnApplied=new Map<string,number>();
  for(const r of returns){const id=String(r.saleId||"");if(!id)continue;const applied=r.balanceApplied!==undefined&&r.balanceApplied!==null?amount(r.balanceApplied):r.creditAmount!==undefined&&r.creditAmount!==null?0:Math.max(0,amount(r.amount)-amount(r.refundAmount)-amount(r.cashRefund));returnApplied.set(id,(returnApplied.get(id)||0)+applied);}
  const paymentRows=payments.filter(p=>{const t=String(p.type||"").toLowerCase();return t==="sale_payment"||t==="advance_applied"||(!t&&Boolean(p.saleId));});
  const invoiceRows=sales.map((s:any)=>{
    const id=String(s.id||"");
    const due=invoiceBalance(s,returnApplied.get(id)||0);
    const events=paymentRows.filter(p=>String(p.saleId||"")===id).sort((a,b)=>new Date(a.date||a.paidAt||a.createdAt||0).getTime()-new Date(b.date||b.paidAt||b.createdAt||0).getTime());
    const recorded=events.reduce((n,p)=>n+Math.max(0,amount(p.amount)-amount(p.reversedAmount)),0);
    const legacy=Math.max(0,amount(s.cashReceived)-recorded);
    const paid=Math.max(0,amount(s.total)-due);
    return {...s,_due:due,_paid:paid,_events:events,_legacy:legacy};
  }).filter(s=>s._due>0.009);
  const grouped=new Map<string,any[]>();
  for(const s of invoiceRows){const name=String(s.customerName||"Walk-in Customer").trim()||"Walk-in Customer";const key=String(s.customerId||"")+"|"+name.toLowerCase();grouped.set(key,[...(grouped.get(key)||[]),s]);}
  const customers=[...grouped.entries()].map(([key,list])=>({key,name:String(list[0].customerName||"Walk-in Customer"),phone:String(list[0].customerPhone||list[0].phone||""),invoices:list.sort((a,b)=>new Date(a.date||0).getTime()-new Date(b.date||0).getTime()),balance:list.reduce((n,s)=>n+s._due,0)})).filter(c=>(c.name+" "+c.phone+" "+c.invoices.map(s=>s.invoiceNo||"").join(" ")).toLowerCase().includes(search.toLowerCase())).sort((a,b)=>b.balance-a.balance);
  const total=invoiceRows.reduce((n,s)=>n+s._due,0);
  const invoiceCount=invoiceRows.length;
  return <section className="panel data-panel">
    <div className="panel-head"><div><h3>Customer outstanding balances</h3><p>Customers with unpaid invoices, original invoice dates and recorded collection history</p></div><span className="record-count">{customers.length} customers · {invoiceCount} invoices</span></div>
    <div className="dashboard-grid" style={{gridTemplateColumns:"repeat(auto-fit,minmax(180px,1fr))",marginBottom:16}}><div className="metric-card"><div className="metric-top"><span>Total outstanding</span><span className="metric-icon blue">◷</span></div><strong>{money(total)}</strong><small>Across all active unpaid invoices</small></div><div className="metric-card"><div className="metric-top"><span>Customers owing</span><span className="metric-icon gold">♙</span></div><strong>{customers.length}</strong><small>Customers with a remaining balance</small></div><div className="metric-card"><div className="metric-top"><span>Unpaid invoices</span><span className="metric-icon violet">▤</span></div><strong>{invoiceCount}</strong><small>Invoices with an outstanding amount</small></div></div>
    <div className="data-toolbar"><div><h3>Customer balances</h3><p>Open a customer section to see invoice-level details</p></div><input className="search-input" placeholder="Search customer, phone or invoice…" value={search} onChange={e=>setSearch(e.target.value)}/></div>
    {!customers.length?<div className="empty-inline">{search?"No outstanding customers match your search.":"There are no outstanding customer balances at present."}</div>:customers.map(c=><section key={c.key} className="panel" style={{marginTop:14,padding:14}}>
      <div className="panel-head"><div><h3>{c.name}</h3><p>{c.phone||"Phone not recorded"} · {c.invoices.length} unpaid invoice{c.invoices.length===1?"":"s"}</p></div><strong className="amount-cell">{money(c.balance)}</strong></div>
      <div className="table-wrap"><table><thead><tr><th>INVOICE</th><th>INVOICE DATE</th><th>DUE DATE</th><th>INVOICE TOTAL</th><th>PAID</th><th>OUTSTANDING</th><th>COLLECTION HISTORY</th></tr></thead><tbody>{c.invoices.map((s:any,i:number)=><tr key={String(s.id||s.invoiceNo||i)}><td><b className="invoice-id">{s.invoiceNo||"Invoice"}</b></td><td>{s.date?new Date(s.date).toLocaleString("en-PK",{timeZone:"Asia/Karachi"}):"—"}</td><td>{s.dueDate||s.paymentDueDate?dateLabel(s.dueDate||s.paymentDueDate):"—"}</td><td>{money(amount(s.total))}</td><td>{money(s._paid)}</td><td><b>{money(s._due)}</b></td><td>{s._events.length?s._events.map((p:any,j:number)=><div key={String(p.id||j)}>{dateLabel(p.date||p.paidAt||p.createdAt)} · {money(Math.max(0,amount(p.amount)-amount(p.reversedAmount)))}</div>):s._legacy>0?<div>Legacy receipt · {money(s._legacy)}</div>:<span className="muted">No collection recorded</span>}</td></tr>)}</tbody></table></div>
    </section>)}
    <p className="muted" style={{marginTop:14}}>Balances are calculated from saved invoice balances and recorded returns. Collection dates are shown from payment records; invoices without a recorded collection history are identified separately.</p>
  </section>;
}


function StockValueWorkspace({rows}:{rows:RecordRow[]}) {
  const [search,setSearch]=useState("");
  const products:any[]=rows.filter((r:RecordRow)=>r.collection==="mberp_products").map((r:RecordRow)=>({...r.data,id:r.data?.id||r.record_id}));
  const filtered=products.filter(p=>(String(p.name||"")+" "+String(p.sku||"")+" "+String(p.category||"")+" "+String(p.unit||"")).toLowerCase().includes(search.toLowerCase())).sort((a,b)=>String(a.name||"").localeCompare(String(b.name||"")));
  const totalQty=filtered.reduce((sum,p)=>sum+Math.max(0,amount(p.qty)),0);
  const totalCost=filtered.reduce((sum,p)=>sum+Math.max(0,amount(p.qty))*Math.max(0,amount(p.cost)),0);
  const allStockCost=products.reduce((sum,p)=>sum+Math.max(0,amount(p.qty))*Math.max(0,amount(p.cost)),0);
  const moneyExact=(v:number)=>new Intl.NumberFormat("en-PK",{style:"currency",currency:"PKR",minimumFractionDigits:2,maximumFractionDigits:2}).format(Number.isFinite(v)?v:0);
  return <section className="panel data-panel">
    <div className="panel-head"><div><h3>Stock cost valuation</h3><p>Current quantity × current product cost · grouped by product</p></div><span className="record-count">{products.length} products</span></div>
    <div className="dashboard-grid" style={{gridTemplateColumns:"repeat(auto-fit,minmax(180px,1fr))",marginBottom:16}}>
      <div className="metric-card"><div className="metric-top"><span>Total stock cost</span><span className="metric-icon violet">▤</span></div><strong>{moneyExact(allStockCost)}</strong><small>All products in the selected branch scope</small></div>
      <div className="metric-card"><div className="metric-top"><span>Products</span><span className="metric-icon blue">▣</span></div><strong>{products.length.toLocaleString("en-PK")}</strong><small>Including products with zero stock</small></div>
      <div className="metric-card"><div className="metric-top"><span>Quantity in view</span><span className="metric-icon gold">□</span></div><strong>{totalQty.toLocaleString("en-PK",{maximumFractionDigits:3})}</strong><small>Sum of displayed product quantities</small></div>
    </div>
    <div className="data-toolbar"><div><h3>Product-wise stock value</h3><p>{filtered.length} products · filtered stock cost {moneyExact(totalCost)}</p></div><input className="search-input" placeholder="Search product, SKU or category…" value={search} onChange={e=>setSearch(e.target.value)}/></div>
    <div className="table-wrap"><table><thead><tr><th>PRODUCT</th><th>SKU</th><th>CATEGORY</th><th>STOCK QTY</th><th>UNIT COST</th><th className="align-right">TOTAL STOCK COST</th></tr></thead><tbody>
      {filtered.map((p:any,i:number)=>{const qty=Math.max(0,amount(p.qty));const cost=Math.max(0,amount(p.cost));return <tr key={String(p.id||i)}><td><b>{p.name||"Unnamed product"}</b></td><td>{p.sku||"—"}</td><td>{p.category||"—"}</td><td><b>{qty.toLocaleString("en-PK",{maximumFractionDigits:3})}</b> {p.unit||"piece"}</td><td>{moneyExact(cost)}</td><td className="align-right amount-cell"><b>{moneyExact(qty*cost)}</b></td></tr>;})}
      {!filtered.length&&<tr><td colSpan={6} className="empty-cell">{search?"No products match your search.":"No products have been added yet."}</td></tr>}
    </tbody><tfoot><tr><th colSpan={3}>TOTAL · {filtered.length} PRODUCTS</th><th>{totalQty.toLocaleString("en-PK",{maximumFractionDigits:3})}</th><th>—</th><th className="align-right">{moneyExact(totalCost)}</th></tr></tfoot></table></div>
    <p className="muted" style={{marginTop:14}}>Valuation uses each product’s saved base-unit stock quantity and current cost price. Example: 15.92 boxes × Rs 440 per box = Rs 7,004.80. This report does not edit stock or costs.</p>
  </section>;
}

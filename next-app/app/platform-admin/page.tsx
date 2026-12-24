"use client";

import { useCallback, useEffect, useState } from "react";
import { getSupabase } from "../../lib/supabase";

type RequestRow = { id:string; business_name:string; contact_email:string; contact_name:string; contact_phone:string|null; status:string; created_at:string };
type Plan = { id:string; name:string; trial_days:number; billing_interval:string; price:number; currency:string };
export default function PlatformAdminPage() {
  const supabase=getSupabase();
  const [allowed,setAllowed]=useState<boolean|null>(null);
  const [requests,setRequests]=useState<RequestRow[]>([]);
  const [plans,setPlans]=useState<Plan[]>([]);
  const [selectedPlan,setSelectedPlan]=useState("");
  const [busy,setBusy]=useState("");
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");

  const load=useCallback(async()=>{
    setError("");
    const {data:auth}=await supabase.auth.getSession();
    if(!auth.session){setAllowed(false);setError("Sign in with the separate platform administrator account.");return;}
    const {data:isAdmin,error:adminError}=await supabase.rpc("etihad_is_platform_admin");
    if(adminError||!isAdmin){setAllowed(false);setError("This account is not authorised as a platform administrator.");return;}
    setAllowed(true);
    const [r,p]=await Promise.all([
      supabase.from("etihad_registration_requests").select("id,business_name,contact_email,contact_name,contact_phone,status,created_at").eq("status","pending").order("created_at",{ascending:true}),
      supabase.from("etihad_subscription_plans").select("id,name,trial_days,billing_interval,price,currency").eq("is_active",true).order("name")
    ]);
    if(r.error)throw r.error;
    if(p.error)throw p.error;
    setRequests((r.data||[]) as RequestRow[]);
    setPlans((p.data||[]) as Plan[]);
    if(!selectedPlan&&p.data?.[0])setSelectedPlan(p.data[0].id);
  },[supabase,selectedPlan]);

  useEffect(()=>{void load().catch(e=>setError(e instanceof Error?e.message:"Could not load administrator data."));},[load]);

  async function review(row:RequestRow,decision:"approve"|"reject"){
    setBusy(row.id);setError("");setNotice("");
    try{
      const {error:rpcError}=await supabase.rpc("etihad_review_registration",{
        p_request_id:row.id,p_decision:decision,p_plan_id:decision==="approve"?selectedPlan:null,
        p_trial_days:0,p_admin_note:null
      });
      if(rpcError)throw rpcError;
      setNotice(decision==="approve"?"Business approved and workspace provisioned.":"Registration request rejected.");
      await load();
    }catch(e){setError(e instanceof Error?e.message:"The review action failed.");}
    finally{setBusy("");}
  }

  return <main style={{minHeight:"100vh",background:"#f4f5f7",padding:"clamp(18px,4vw,42px)",color:"#17283e"}}>
    <div style={{maxWidth:1000,margin:"0 auto"}}>
      <div style={{fontSize:11,fontWeight:800,letterSpacing:2,color:"#9b783c"}}>ETIHAD TRADERS · PLATFORM CONTROL</div>
      <h1 style={{fontSize:32,margin:"10px 0 6px"}}>Business approvals</h1>
      <p style={{color:"#667085",margin:"0 0 24px",lineHeight:1.6}}>Review new business registrations and assign their initial subscription plan.</p>
      {error&&<div role="alert" style={{background:"#fff0ef",color:"#9e312b",padding:13,borderRadius:10,marginBottom:14}}>{error}</div>}
      {notice&&<div role="status" style={{background:"#edf7f0",color:"#216344",padding:13,borderRadius:10,marginBottom:14}}>{notice}</div>}
      {allowed===true&&<section style={{background:"#fff",border:"1px solid #e4e7ec",borderRadius:16,padding:20}}>
        <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",gap:12,flexWrap:"wrap",marginBottom:18}}>
          <div><h2 style={{fontSize:18,margin:0}}>Pending applications</h2><p style={{fontSize:12,color:"#667085",margin:"5px 0 0"}}>{requests.length} awaiting review</p></div>
          <button onClick={()=>void load()} style={buttonSecondary}>Refresh</button>
        </div>
        <label style={{display:"grid",gap:6,fontSize:12,fontWeight:700,maxWidth:420,marginBottom:20}}>Default approval plan
          <select value={selectedPlan} onChange={e=>setSelectedPlan(e.target.value)} style={inputStyle}>
            <option value="">Select plan</option>{plans.map(p=><option key={p.id} value={p.id}>{p.name} · {p.trial_days? p.trial_days+" day trial":p.billing_interval}</option>)}
          </select>
        </label>
        {!requests.length?<div style={{padding:"30px 10px",textAlign:"center",color:"#7b8492"}}>No pending registrations.</div>:<div style={{display:"grid",gap:12}}>
          {requests.map(row=><article key={row.id} style={{border:"1px solid #e8ebef",borderRadius:13,padding:16,display:"grid",gap:8}}>
            <div style={{display:"flex",justifyContent:"space-between",gap:12,flexWrap:"wrap"}}><strong style={{fontSize:16}}>{row.business_name}</strong><span style={{fontSize:11,color:"#8a6b32",fontWeight:800}}>PENDING</span></div>
            <div style={{fontSize:13,color:"#526071",lineHeight:1.7}}>{row.contact_name} · {row.contact_email}{row.contact_phone?" · "+row.contact_phone:""}<br/>Submitted {new Date(row.created_at).toLocaleString()}</div>
            <div style={{display:"flex",gap:8,flexWrap:"wrap",marginTop:4}}>
              <button disabled={busy===row.id||!selectedPlan} onClick={()=>void review(row,"approve")} style={{...buttonPrimary,opacity:(busy===row.id || !selectedPlan) ? 0.55 : 1}}>{busy===row.id?"Processing…":"Approve & activate"}</button>
              <button disabled={busy===row.id} onClick={()=>void review(row,"reject")} style={buttonSecondary}>Reject</button>
            </div>
          </article>)}
        </div>}
      </section>}
      <p style={{fontSize:12,color:"#7b8492",marginTop:18,lineHeight:1.6}}>Access is controlled by the database platform-admin allowlist. Do not use an ordinary business owner account as a platform administrator.</p>
    </div>
  </main>;
}

const buttonPrimary:React.CSSProperties={border:0,borderRadius:9,padding:"10px 14px",background:"#17283e",color:"#fff",fontSize:12,fontWeight:750,cursor:"pointer"};
const buttonSecondary:React.CSSProperties={border:"1px solid #d9dfe7",borderRadius:9,padding:"10px 14px",background:"#fff",color:"#344054",fontSize:12,fontWeight:700,cursor:"pointer"};
const inputStyle:React.CSSProperties={border:"1px solid #d9dfe7",borderRadius:9,padding:"11px 12px",background:"#fff",color:"#17283e"};

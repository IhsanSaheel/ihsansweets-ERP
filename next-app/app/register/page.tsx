"use client";

import { FormEvent, useState } from "react";
import Link from "next/link";
import { getSupabase } from "../../lib/supabase";

type Mode = "register" | "signin";
export default function RegisterBusinessPage() {
  const [mode, setMode] = useState<Mode>("register");
  const [businessName, setBusinessName] = useState("");
  const [contactName, setContactName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true); setError(""); setMessage("");
    const supabase = getSupabase();
    try {
      if (mode === "register") {
        const { data, error: signUpError } = await supabase.auth.signUp({
          email: email.trim(),
          password,
          options: { data: { full_name: contactName.trim(), name: contactName.trim() } },
        });
        if (signUpError) throw signUpError;
        if (!data.session) {
          setMessage("Your login account has been created. Check your email to confirm it, then return here and choose “I already have an account” to submit your business for approval.");
          setMode("signin");
          return;
        }
      } else {
        const { error: signInError } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
        if (signInError) throw signInError;
      }

      const { error: requestError } = await supabase.rpc("etihad_submit_registration", {
        p_business_name: businessName.trim(),
        p_contact_name: contactName.trim() || email.split("@")[0],
        p_contact_phone: phone.trim() || null,
      });
      if (requestError) throw requestError;
      setMessage("Your business registration has been submitted successfully. It is now pending review by the platform administrator. You can sign in after approval.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "We could not submit your request. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main style={{minHeight:"100vh",background:"#f5f3ee",display:"grid",placeItems:"center",padding:20,color:"#18263a"}}>
      <section style={{width:"100%",maxWidth:520,background:"#fff",border:"1px solid #e8e2d7",borderRadius:22,padding:"clamp(22px,5vw,38px)",boxShadow:"0 18px 60px rgba(25,35,48,.08)"}}>
        <div style={{fontSize:11,fontWeight:800,letterSpacing:2,color:"#a27d39"}}>BUSINESS WORKSPACE PLATFORM</div>
        <h1 style={{fontSize:30,lineHeight:1.15,margin:"12px 0 8px",letterSpacing:-.8}}>{mode==="register"?"Register your business":"Submit your business request"}</h1>
        <p style={{color:"#667085",fontSize:14,lineHeight:1.6,margin:"0 0 24px"}}>Create a secure login, then submit your business details. Your workspace is activated only after administrator approval.</p>
        <form onSubmit={submit} style={{display:"grid",gap:13}}>
          {mode==="register"&&<><label style={label}>Business name<input style={field} required minLength={2} maxLength={160} value={businessName} onChange={e=>setBusinessName(e.target.value)} placeholder="Your shop or company name"/></label><label style={label}>Your name<input style={field} required minLength={2} maxLength={120} value={contactName} onChange={e=>setContactName(e.target.value)} placeholder="Owner or contact person"/></label><label style={label}>Phone number <span style={{fontWeight:400,color:"#89919d"}}>(optional)</span><input style={field} value={phone} onChange={e=>setPhone(e.target.value)} placeholder="+92 …"/></label></>}
          {mode==="signin"&&<><label style={label}>Business name<input style={field} required minLength={2} maxLength={160} value={businessName} onChange={e=>setBusinessName(e.target.value)} placeholder="Your shop or company name"/></label><label style={label}>Contact name<input style={field} value={contactName} onChange={e=>setContactName(e.target.value)} placeholder="Owner or contact person (optional)"/></label><label style={label}>Phone number <span style={{fontWeight:400,color:"#89919d"}}>(optional)</span><input style={field} value={phone} onChange={e=>setPhone(e.target.value)} placeholder="+92 …"/></label></>}
          <label style={label}>Email address<input style={field} type="email" required autoComplete="email" value={email} onChange={e=>setEmail(e.target.value)} placeholder="you@company.com"/></label>
          <label style={label}>Password<input style={field} type="password" required minLength={8} autoComplete={mode==="register"?"new-password":"current-password"} value={password} onChange={e=>setPassword(e.target.value)} placeholder="At least 8 characters"/></label>
          {error&&<div role="alert" style={{padding:12,borderRadius:10,background:"#fff0ef",color:"#a33b35",fontSize:13}}>{error}</div>}
          {message&&<div role="status" style={{padding:13,borderRadius:10,background:"#eef7f1",color:"#216344",fontSize:13,lineHeight:1.55}}>{message}</div>}
          <button disabled={busy} style={{border:0,borderRadius:11,padding:14,background:"#17283e",color:"#fff",fontWeight:750,fontSize:14,cursor:busy?"wait":"pointer",opacity:busy ? 0.7 : 1,marginTop:5}}>{busy?"Please wait…":mode==="register"?"Create account & submit request":"Sign in & submit request"}</button>
        </form>
        <button onClick={()=>{setMode(mode==="register"?"signin":"register");setError("");setMessage("");}} style={{border:0,background:"transparent",color:"#8a6b32",fontWeight:700,padding:"17px 0 0",cursor:"pointer",fontSize:13}}>{mode==="register"?"I already have an account":"Create a new account"}</button>
        <div style={{borderTop:"1px solid #eee9df",marginTop:20,paddingTop:16,fontSize:12,color:"#7a8492",lineHeight:1.6}}>Your business data will be kept separate from every other company. Registration does not grant access until it is approved.<div style={{marginTop:10}}><Link href="/" style={{color:"#536276",fontWeight:700,textDecoration:"none"}}>← Back to sign in</Link></div></div>
      </section>
    </main>
  );
}

const label: React.CSSProperties = {display:"grid",gap:6,fontSize:12,fontWeight:750,color:"#344054"};
const field: React.CSSProperties = {width:"100%",boxSizing:"border-box",border:"1px solid #d9dfe7",borderRadius:10,padding:"12px 13px",fontSize:14,color:"#17283e",outlineColor:"#b58d48",background:"#fff"};

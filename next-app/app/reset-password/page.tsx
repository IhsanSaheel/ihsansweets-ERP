"use client";

import { FormEvent, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { getSupabase } from "@/lib/supabase";


export default function ResetPasswordPage() {
  const supabase = getSupabase();
  const router = useRouter();
  const [ready,setReady] = useState(false);
  const [password,setPassword] = useState("");
  const [confirm,setConfirm] = useState("");
  const [busy,setBusy] = useState(false);
  const [message,setMessage] = useState("");
  const [valid,setValid] = useState(false);

  useEffect(() => {
    let settled = false;
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === "PASSWORD_RECOVERY" || (session && (event === "SIGNED_IN" || event === "INITIAL_SESSION"))) {
        settled = true;
        setValid(true);
        setReady(true);
      }
    });
    void supabase.auth.getSession().then(({data}) => {
      if (!settled && data.session) { setValid(true); setReady(true); }
      else if (!settled) { setReady(true); setValid(false); }
    });
    return () => subscription.unsubscribe();
  },[supabase]);

  async function submit(e:FormEvent) {
    e.preventDefault();
    setMessage("");
    if(password.length < 8) { setMessage("Use at least 8 characters."); return; }
    if(password !== confirm) { setMessage("The passwords do not match."); return; }
    setBusy(true);
    const {error} = await supabase.auth.updateUser({password});
    setBusy(false);
    if(error) { setMessage(error.message); return; }
    setMessage("Your password has been updated successfully. You can now sign in.");
    setPassword(""); setConfirm("");
    window.setTimeout(()=>router.replace("/"),1800);
  }

  return <main style={{minHeight:"100vh",display:"grid",placeItems:"center",padding:24,background:"linear-gradient(145deg,#f4f6f1,#e9eee7)",fontFamily:"Arial,sans-serif",color:"#18352b"}}>
    <section style={{width:"100%",maxWidth:440,background:"#fff",border:"1px solid #e1e8df",borderRadius:22,padding:32,boxShadow:"0 18px 55px rgba(19,54,39,.10)"}}>
      <div style={{textAlign:"center",marginBottom:24}}>
        <div aria-label="Ihsan Sweets & Supplies" style={{display:"inline-flex",flexDirection:"column",alignItems:"center",justifyContent:"center",margin:"0 auto 12px",padding:"12px 22px",border:"2px solid #b88a32",borderRadius:18,background:"linear-gradient(145deg,#171717,#302719)",boxShadow:"0 8px 24px rgba(0,0,0,.12)"}}>
          <span style={{fontSize:34,fontWeight:900,letterSpacing:-1.5,lineHeight:1,color:"#e8bd58",textShadow:"0 2px 3px #000"}}>Ihsan</span>
          <span style={{fontSize:13,fontWeight:800,letterSpacing:1.1,color:"#fff",marginTop:5}}>SWEETS <span style={{color:"#e8bd58"}}>&amp;</span> SUPPLIES</span>
        </div>
        <div style={{fontSize:11,fontWeight:800,letterSpacing:2,color:"#a47b31"}}>IHSAN SWEETS & SUPPLIES</div>
        <h1 style={{fontSize:26,margin:"10px 0 8px",color:"#18352b"}}>Create a new password</h1>
        <p style={{fontSize:14,lineHeight:1.6,color:"#66756c",margin:0}}>Secure your account with a new password.</p>
      </div>
      {!ready ? <p style={{textAlign:"center",color:"#66756c"}}>Verifying your secure reset link…</p> : !valid ? <div style={{background:"#fff7e8",border:"1px solid #f0d9a8",padding:14,borderRadius:12,fontSize:14,lineHeight:1.6}}>This reset link is invalid, expired, or has already been used. Return to the app and request a new password reset email.</div> : <form onSubmit={submit} style={{display:"grid",gap:14}}>
        <label style={{fontSize:13,fontWeight:700}}>New password<input required type="password" autoComplete="new-password" minLength={8} value={password} onChange={e=>setPassword(e.target.value)} placeholder="At least 8 characters" style={{display:"block",width:"100%",boxSizing:"border-box",marginTop:7,padding:13,border:"1px solid #d6dfd7",borderRadius:10,fontSize:15}}/></label>
        <label style={{fontSize:13,fontWeight:700}}>Confirm new password<input required type="password" autoComplete="new-password" minLength={8} value={confirm} onChange={e=>setConfirm(e.target.value)} placeholder="Enter password again" style={{display:"block",width:"100%",boxSizing:"border-box",marginTop:7,padding:13,border:"1px solid #d6dfd7",borderRadius:10,fontSize:15}}/></label>
        <button disabled={busy} type="submit" style={{border:0,borderRadius:11,padding:14,background:"#174b37",color:"#fff",fontWeight:800,fontSize:15,cursor:"pointer",opacity:busy?.7:1}}>{busy?"Updating password…":"Update password"}</button>
        {message&&<p role="status" style={{fontSize:13,lineHeight:1.5,color:message.includes("successfully")?"#23734e":"#a33b35",margin:0}}>{message}</p>}
      </form>}
      <p style={{textAlign:"center",fontSize:11,color:"#87938b",margin:"24px 0 0"}}>Sweetness in Every Moment · Ihsan Sweets & Supplies</p>
    </section>
  </main>;
}

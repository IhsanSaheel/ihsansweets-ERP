import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type","Access-Control-Allow-Methods":"POST, OPTIONS"};
const reply=(status:number,body:Record<string,unknown>)=>new Response(JSON.stringify(body),{status,headers:{...cors,"Content-Type":"application/json"}});
Deno.serve(async(req:Request)=>{
 if(req.method==="OPTIONS")return new Response("ok",{headers:cors});
 if(req.method!=="POST")return reply(405,{error:"Method not allowed"});
 const token=(req.headers.get("Authorization")||"").replace(/^Bearer\s+/i,"");
 if(!token)return reply(401,{error:"Sign in as the business owner first."});
 const url=Deno.env.get("SUPABASE_URL"),serviceKey=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
 if(!url||!serviceKey)return reply(500,{error:"Employee account editing is not configured."});
 const admin=createClient(url,serviceKey,{auth:{persistSession:false,autoRefreshToken:false}});
 const {data:authData,error:authError}=await admin.auth.getUser(token);
 if(authError||!authData.user)return reply(401,{error:"Your session is invalid or expired. Sign in again."});
 const body=await req.json().catch(()=>null);if(!body)return reply(400,{error:"Invalid request body."});
 const {org_id,user_id,full_name,employee_code,email,phone,designation,base_salary}=body;
 if(!org_id||!user_id||!String(full_name||"").trim()||!String(employee_code||"").trim()||!String(email||"").trim())return reply(400,{error:"Employee name, code and email are required."});
 const requestedPassword=typeof body.password==="string"?body.password:"";
 if(requestedPassword&&requestedPassword.length<12)return reply(400,{error:"New employee password must be at least 12 characters."});
 const normalizedEmail=String(email).trim().toLowerCase();
 if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail))return reply(400,{error:"Enter a valid email address."});
 const salary=Number(base_salary);if(!Number.isFinite(salary)||salary<0)return reply(400,{error:"Enter a valid non-negative salary."});
 if(String(employee_code).trim().length<2||String(employee_code).trim().length>40)return reply(400,{error:"Employee code must be between 2 and 40 characters."});
 const {data:owner,error:ownerError}=await admin.from("etihad_memberships").select("role,active").eq("org_id",org_id).eq("user_id",authData.user.id).maybeSingle();
 if(ownerError||!owner?.active||owner.role!=="owner")return reply(403,{error:"Only the active business owner can edit employee accounts."});
 const {data:profile,error:profileError}=await admin.from("etihad_employee_profiles").select("*").eq("org_id",org_id).eq("user_id",user_id).maybeSingle();
 if(profileError||!profile)return reply(404,{error:"Employee profile not found in this business."});
 const {data:membership,error:membershipError}=await admin.from("etihad_memberships").select("role,branch_ids,permissions,active").eq("org_id",org_id).eq("user_id",user_id).maybeSingle();
 if(membershipError||!membership)return reply(404,{error:"Employee login membership was not found. Recreate or restore access before editing permissions."});
 const allowedRoles=["manager","cashier","stockkeeper","accountant"];
 if(!allowedRoles.includes(String(body.role||"")))return reply(400,{error:"Choose a valid employee role."});
 if(!Array.isArray(body.branch_ids)||body.branch_ids.length===0||body.branch_ids.some((x:unknown)=>typeof x!=="string"))return reply(400,{error:"Assign at least one branch."});
 const uniqueBranches=[...new Set(body.branch_ids as string[])];
 const {data:branchRows,error:branchError}=await admin.from("etihad_records").select("record_id").eq("org_id",org_id).eq("collection","mberp_branches").in("record_id",uniqueBranches);
 if(branchError||!branchRows||branchRows.length!==uniqueBranches.length)return reply(400,{error:"One or more selected branches do not belong to this business."});
 const allowedPermissions=["sales","customers","products","purchases","suppliers","payments","expenses","reports","employees","returns","transfers"];
 if(!Array.isArray(body.permissions)||body.permissions.some((x:unknown)=>typeof x!=="string"||!allowedPermissions.includes(x)))return reply(400,{error:"Invalid section permissions."});
 const selectedPermissions=[...new Set(body.permissions as string[])];
 const cleanPermissions:Record<string,boolean>={};
 for(const key of allowedPermissions){if(selectedPermissions.includes(key))cleanPermissions[key]=true;}
 if(selectedPermissions.includes("transfers"))cleanPermissions.stock=true;
 if(selectedPermissions.includes("returns"))cleanPermissions.sales_returns=true;
 if(selectedPermissions.includes("customers")){cleanPermissions.customer_balances=true;cleanPermissions.customer_account_credits=true;}
 if(selectedPermissions.includes("suppliers")){cleanPermissions.supplier_payments=true;cleanPermissions.supplier_returns=true;}
 if(user_id===authData.user.id)return reply(400,{error:"Use your own account settings to change your owner login details."});
 const {data:duplicate,error:duplicateError}=await admin.from("etihad_employee_profiles").select("user_id").eq("org_id",org_id).eq("employee_code",String(employee_code).trim()).neq("user_id",user_id).limit(1);
 if(duplicateError)return reply(400,{error:"Could not verify employee code uniqueness."});
 if(duplicate?.length)return reply(409,{error:"That employee code is already used by another employee."});
 const {data:authUser,error:getUserError}=await admin.auth.admin.getUserById(user_id);
 if(getUserError||!authUser.user)return reply(404,{error:"Employee login account was not found."});
 const oldEmail=authUser.user.email||profile.email||"";
 const emailChanged=oldEmail.toLowerCase()!==normalizedEmail;
 if(emailChanged){
  const {error:updateAuthError}=await admin.auth.admin.updateUserById(user_id,{email:normalizedEmail,email_confirm:true,user_metadata:{...(authUser.user.user_metadata||{}),full_name:String(full_name).trim()}});
  if(updateAuthError)return reply(400,{error:"Login email could not be changed: "+updateAuthError.message});
 }
 const {error:membershipUpdateError}=await admin.from("etihad_memberships").update({role:String(body.role),branch_ids:uniqueBranches,permissions:cleanPermissions}).eq("org_id",org_id).eq("user_id",user_id);
 if(membershipUpdateError){
  if(emailChanged&&oldEmail)await admin.auth.admin.updateUserById(user_id,{email:oldEmail,email_confirm:true});
  return reply(400,{error:"Employee access settings could not be saved; email change was rolled back. "+membershipUpdateError.message});
 }
 const {error:updateProfileError}=await admin.from("etihad_employee_profiles").update({full_name:String(full_name).trim(),employee_code:String(employee_code).trim(),email:normalizedEmail,phone:String(phone||"").trim(),designation:String(designation||"").trim(),base_salary:salary,updated_at:new Date().toISOString()}).eq("org_id",org_id).eq("user_id",user_id);
 if(updateProfileError){
  await admin.from("etihad_memberships").update({role:membership.role,branch_ids:membership.branch_ids,permissions:membership.permissions}).eq("org_id",org_id).eq("user_id",user_id);
  if(emailChanged&&oldEmail)await admin.auth.admin.updateUserById(user_id,{email:oldEmail,email_confirm:true});
  return reply(400,{error:"Employee profile could not be updated; access settings and email change were rolled back. "+updateProfileError.message});
 }
 const authUpdate:Record<string,unknown>={user_metadata:{...(authUser.user.user_metadata||{}),full_name:String(full_name).trim()}};
 if(requestedPassword)authUpdate.password=requestedPassword;
 const {error:authUpdateError}=await admin.auth.admin.updateUserById(user_id,authUpdate);
 if(authUpdateError)return reply(400,{error:"Employee details were saved, but the login password could not be updated: "+authUpdateError.message});
 return reply(200,{success:true,password_changed:!!requestedPassword,email_changed:emailChanged,email:normalizedEmail,role:String(body.role),branch_ids:uniqueBranches,permissions:cleanPermissions,message:"Employee profile, login password and access settings updated."});
});
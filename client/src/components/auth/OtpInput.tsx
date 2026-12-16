import { useState, type FormEvent } from "react";
interface Props { length?: number; onComplete: (code: string) => void; disabled?: boolean }
export function OtpInput({length=6,onComplete,disabled=false}:Props) {
 const [code,setCode]=useState("");
 const submit=(e:FormEvent)=>{e.preventDefault();if(code.length===length&&!disabled)onComplete(code)};
 return <form onSubmit={submit} className="space-y-4">
  <label className="block text-sm font-medium" htmlFor="login-otp">Verification code</label>
  <input id="login-otp" name="one-time-code" type="text" inputMode="numeric" autoComplete="one-time-code" autoFocus
   value={code} maxLength={length} disabled={disabled} aria-describedby="otp-help"
   onChange={e=>setCode(e.target.value.replace(/[^0-9]/g,"").slice(0,length))}
   className="w-full h-14 text-center text-2xl tracking-[.45em] font-semibold rounded-xl border border-border-light bg-background focus:border-primary focus:ring-2 focus:ring-primary/20" />
  <p id="otp-help" className="text-xs text-muted">Enter or paste the latest {length}-digit code from your email.</p>
  <button type="submit" disabled={disabled||code.length!==length} className="w-full rounded-xl bg-primary text-white px-5 py-3 font-semibold disabled:opacity-50">{disabled?"Verifying…":"Verify & sign in"}</button>
 </form>;
}

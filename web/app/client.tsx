"use client"
import {useQuery,QueryClient,QueryClientProvider} from "@tanstack/react-query"
import {useState,ReactNode,FormEvent} from "react"
import {Slot} from "@radix-ui/react-slot"
import {cva} from "class-variance-authority"
import {twMerge} from "tailwind-merge"

const button=cva("inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2 font-semibold transition-colors disabled:opacity-50",{variants:{variant:{default:"primary",outline:"outline-btn"}}})
export function Button({asChild,variant="default",className,...props}:React.ComponentProps<"button">&{asChild?:boolean,variant?:"default"|"outline"}){const Comp=asChild?Slot:"button";return <Comp className={twMerge(button({variant}),className)} {...props}/>}
export type User={id:number,email:string,role:string,full_name:string,phone:string,notify_enabled:boolean}
let renewing:Promise<Response>|undefined
export async function api<T=unknown>(path:string,body?:unknown,method=body===undefined?"GET":"POST"):Promise<T>{
 const send=()=>fetch("/api"+path,{method,headers:{"X-Cinema":"1",...(body instanceof FormData?{}:{"Content-Type":"application/json"})},body:body instanceof FormData?body:JSON.stringify(body)})
 let r=await send()
 if(r.status===401&&!["/login","/register","/logout"].includes(path)){
 renewing??=fetch("/api/refresh",{method:"POST",headers:{"X-Cinema":"1"}}).finally(()=>{renewing=undefined})
 if((await renewing).ok)r=await send()
 }
 if(!r.ok)throw new Error((await r.json().catch(()=>null))?.error||"Не удалось выполнить запрос")
 return r.json()
}
export function useData<T>(path:string){return useQuery({queryKey:[path],queryFn:()=>api<T>(path),enabled:!!path})}
export function feedback(p:{error:Error|null,isPending:boolean}){return p.error?<p role="alert">{p.error.message}</p>:p.isPending?<div className="skeleton">Загрузка…</div>:null}
export function Provider({children}:{children:ReactNode}){const [client]=useState(()=>new QueryClient({defaultOptions:{queries:{retry:false,refetchOnWindowFocus:false}}}));return <QueryClientProvider client={client}>{children}</QueryClientProvider>}
export function Form({save,children,title="Сохранить",className=""}:{save:(f:FormData)=>Promise<unknown>,children:ReactNode,title?:string,className?:string}){
 const [msg,set]=useState(""),[busy,wait]=useState(false)
 async function submit(e:FormEvent<HTMLFormElement>){e.preventDefault();wait(true);set("");try{await save(new FormData(e.currentTarget));set("Готово")}catch(err){set((err as Error).message)}finally{wait(false)}}
 return <form onSubmit={submit} className={"stack "+className}>{children}{msg&&<p role="status">{msg}</p>}<Button disabled={busy}>{busy?"Подождите…":title}</Button></form>
}
export function Login({done}:{done:()=>void}){
 const [reg,toggle]=useState(false)
 return <section className="card narrow"><h1>{reg?"Регистрация":"Вход"}</h1><Form key={String(reg)} title={reg?"Создать аккаунт":"Войти"} save={async f=>{await api(reg?"/register":"/login",{email:f.get("email"),password:f.get("password"),consent:f.has("consent")});done()}}>
 <label>Электронная почта<input required name="email" type="email" autoComplete="email"/></label>
 <label>Пароль<input required name="password" type="password" minLength={8} placeholder="От 8 символов" autoComplete={reg?"new-password":"current-password"}/></label>
 {reg&&<label><input required type="checkbox" name="consent"/> Согласен на обработку персональных данных для оформления билетов и ведения профиля</label>}
 </Form><button onClick={()=>toggle(!reg)}>{reg?"Уже есть аккаунт":"Зарегистрироваться"}</button></section>
}
export function Profile({user}:{user:User}){return <Form className="card" save={f=>api("/me",{name:f.get("name"),email:f.get("email"),phone:f.get("phone"),notify:f.has("notify")},"PUT")}><h2>Профиль</h2>
<label>Имя<input name="name" defaultValue={user.full_name||""}/></label><label>Электронная почта<input type="email" required name="email" defaultValue={user.email}/></label><label>Телефон<input name="phone" defaultValue={user.phone||""}/></label><label><input type="checkbox" name="notify" defaultChecked={user.notify_enabled}/> Разрешить уведомления</label></Form>}

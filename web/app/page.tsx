"use client"
import {Schedule} from "./schedule"
import {Catalog} from "./catalog"
import {usePathname} from "next/navigation"
import Link from "next/link"
import {Moon,Play} from "lucide-react"
import {Login,Provider,Profile,api,useData,User,feedback} from "./client"
export default function Page(){return <Provider><Portal/></Provider>}
function Portal(){
 const path=usePathname()
 const session=useData<User>("/me"),user=session.data
 const login=<Login done={()=>location.reload()}/>
 let content:React.ReactNode=<Catalog id={Number(path.split("/")[2])}/>
 if(path==="/schedule")content=<Schedule/>
 if(path==="/account"||path==="/login")content=session.isPending?feedback(session):user?<Profile user={user}/>:login
 return <><header><nav><Link className="brand" href="/"><Play size={32} fill="currentColor"/>СинемаХолл</Link>
 <Link aria-current={path==="/"?"page":undefined} href="/">Афиша</Link>
 <Link href="/schedule" aria-current={path==="/schedule"?"page":undefined}>Расписание</Link>
 {user?.role==="admin"&&<Link href="/admin">Управление</Link>}
 <span className="grow"/>
 <button aria-label="Сменить тему" onClick={()=>{const d=document.documentElement;d.classList.toggle("dark");localStorage.theme=d.className}}><Moon size={20}/></button>
 <Link className="outline-btn" href="/account">{user?"Мои билеты":"Войти"}</Link>
 {user&&<button onClick={async()=>{await api("/logout",{});location.reload()}}>Выйти</button>}
 </nav></header><main>{content}</main></>
}

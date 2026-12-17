"use client"
import Link from "next/link"
import {useState} from "react"
import {useData,feedback} from "./client"
export type Show={id:number,movie_id:number,hall_id:number,cinema_id:number,city:string,cinema:string,hall:string,title:string,address:string,starts_at:string,ends_at:string,base_price:number,status:string}
export const day=(s:string)=>new Date(s).toLocaleDateString("sv-SE",{timeZone:"Europe/Moscow"})
export const clock=(s:string)=>new Date(s).toLocaleTimeString("ru",{timeZone:"Europe/Moscow",hour:"2-digit",minute:"2-digit"})
export const when=(s:string)=>new Date(s).toLocaleString("ru",{timeZone:"Europe/Moscow",day:"numeric",month:"long",hour:"2-digit",minute:"2-digit"})
export const rub=(n:number)=>Number(n).toLocaleString("ru",{maximumFractionDigits:2})+" ₽"
export function useShows(){
 const data=useData<Show[]>("/screenings")
 const [city,C]=useState(""),[cinema,K]=useState(""),[hall,H]=useState(""),[date,D]=useState(""),[time,T]=useState("")
 const all=data.data||[],region=all.filter(s=>!city||s.city===city),venues=region.filter(s=>!cinema||String(s.cinema_id)===cinema)
 const shows=venues.filter(s=>(!hall||String(s.hall_id)===hall)&&(!date||day(s.starts_at)===date)&&(!time||clock(s.starts_at)>=time))
 const filters=<><label>Город<select value={city} onChange={e=>{C(e.target.value);K("");H("")}}><option value="">Все города</option>{[...new Set(all.map(s=>s.city))].map(v=><option key={v}>{v}</option>)}</select></label>
 <label>Кинотеатр<select value={cinema} onChange={e=>{K(e.target.value);H("")}}><option value="">Все кинотеатры</option>{[...new Map(region.map(s=>[s.cinema_id,s.cinema]))].map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
 <label>Дата<input type="date" value={date} onChange={e=>D(e.target.value)}/></label></>
 return {data,shows,filters,active:city||cinema||date,extra:<><label>Зал<select value={hall} onChange={e=>H(e.target.value)}><option value="">Все залы</option>{[...new Map(venues.map(s=>[s.hall_id,s.cinema+" · "+s.hall]))].map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label><label>Начало с (МСК)<input type="time" value={time} onChange={e=>T(e.target.value)}/></label></>}
}
export function Times({shows,short=false}:{shows:Show[],short?:boolean}){return <div className="stack">{shows.slice(0,short?3:undefined).map(s=><Link key={s.id} className="outline-btn" href={"/seats/"+s.id}><small className="block">{s.cinema} · {s.hall}</small>{when(s.starts_at)} · {rub(s.base_price)}</Link>)}{!shows.length&&<small>Нет ближайших сеансов</small>}</div>}
export function Schedule(){const {data,shows,filters,extra}=useShows();return <><h1>Расписание</h1><div className="row filters">{filters}{extra}</div>{feedback(data)||(!shows.length&&<p>Сеансов по вашим фильтрам нет</p>)}{shows.map(s=><article className="row card" key={s.id}><div className="grow"><h3><Link href={"/movie/"+s.movie_id}>{s.title}</Link></h3><p>{s.city}, {s.address} · {s.cinema} · {s.hall}</p></div><Link className="primary" href={"/seats/"+s.id}>{when(s.starts_at)} · {rub(s.base_price)}</Link></article>)}</>}

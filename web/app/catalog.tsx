"use client"
import {Times,useShows} from "./schedule"
import Link from "next/link"
import {useState} from "react"
import {feedback,useData} from "./client"
export type Movie={id:number,title:string,genres:string[],age_limit:number,rating:number,duration_min:number,description:string,trailer_url:string,poster_key:string,is_published:boolean}
export function Poster({movie:m}:{movie:Movie}){return <div className={"poster art"+m.id%4} style={m.poster_key?{backgroundImage:"url(/media/"+m.poster_key+")"}:{}}>{!m.poster_key&&<b>{m.title}</b>}</div>}
export function Catalog({id}:{id?:number}){
 const movies=useData<Movie[]>("/movies")
 const {shows,filters,active,data}=useShows()
 const [query,search]=useState(""),[genre,select]=useState("")
 const list=movies.data||[]
 const filtered=list.filter(m=>id?m.id===id:(!active||shows.some(s=>s.movie_id===m.id))&&m.title.toLowerCase().includes(query.toLowerCase())&&(!genre||m.genres.includes(genre)))
 return <>{!id?<><div><h1>Афиша</h1><p>Фильмы и ближайшие сеансы в кинотеатрах сети</p></div>
 <div className="row filters"><label>Поиск<input type="search" placeholder="Название фильма" value={query} onChange={e=>search(e.target.value)}/></label>
 <label>Жанр<select value={genre} onChange={e=>select(e.target.value)}><option value="">Все жанры</option>{[...new Set(list.flatMap(m=>m.genres))].map(g=><option key={g}>{g}</option>)}</select></label>{filters}</div>
 <h2>Сейчас в прокате</h2></>:<Link href="/">← К афише</Link>}
 {feedback(movies)||(!filtered.length&&<p>Фильмов не найдено</p>)}
 <div className={id?"":"cards"}>{filtered.map(m=><article key={m.id} className={"card movie "+(id?"detail":"")}>
 <Link href={"/movie/"+m.id}><Poster movie={m}/></Link>
 <div className="stack"><div className="row"><small className="tag">{m.age_limit}+</small><strong>★ {Number(m.rating).toFixed(1)}</strong></div>
 <h2><Link href={"/movie/"+m.id}>{m.title}</Link></h2>
 <p>{m.genres.join(" · ")} · {m.duration_min} мин</p>
 {id&&<><p>{m.description}</p>{/^https?:\/\//.test(m.trailer_url)&&<a className="outline-btn" target="_blank" rel="noreferrer" href={m.trailer_url}>Смотреть трейлер ↗</a>}</>}
 {feedback(data)||<Times shows={shows.filter(s=>s.movie_id===m.id)} short={!id}/>}</div></article>)}</div></>
}

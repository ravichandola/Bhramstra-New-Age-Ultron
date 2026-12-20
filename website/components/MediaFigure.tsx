'use client';
import { useRef, useState } from 'react';

type Props = { file:string; alt:string; caption:string; wide?:boolean; animation?:string };
export function MediaFigure({file,alt,caption,wide=false,animation}:Props){
 const dialog=useRef<HTMLDialogElement>(null); const trigger=useRef<HTMLButtonElement>(null); const [playing,setPlaying]=useState(false);
 const src=`/screenshots/${file}`;
 return <figure className={`real-shot ${wide?'real-shot-wide':''}`}>
  <button ref={trigger} type="button" className="media-trigger" onClick={()=>dialog.current?.showModal()} aria-label={`Enlarge: ${alt}`}><img src={playing&&animation?`/screenshots/${animation}`:src} alt={alt}/><span className="media-zoom">⤢ &nbsp; ENLARGE</span></button>
  <figcaption><span>ACTUAL {wide?'CONSOLE':'EXTENSION'} SCREEN</span>{caption}<div className="media-controls"><button type="button" onClick={()=>dialog.current?.showModal()}>Enlarge ↗</button>{animation&&<button type="button" onClick={()=>setPlaying(!playing)}>{playing?'■ Stop walkthrough':'▶ Play walkthrough'}</button>}</div></figcaption>
  <dialog className="media-dialog" ref={dialog} onClose={()=>trigger.current?.focus()} onClick={e=>{if(e.target===e.currentTarget)e.currentTarget.close()}} aria-label={alt}>
   <div className="media-dialog-head"><div><strong>SCREEN PREVIEW</strong><span>{caption}</span></div><button type="button" onClick={()=>dialog.current?.close()} aria-label="Close screenshot">✕</button></div>
   <img src={playing&&animation?`/screenshots/${animation}`:src} alt={alt}/>
  </dialog>
 </figure>;
}

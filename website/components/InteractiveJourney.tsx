'use client';
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';

const states=[
 {label:'Record',number:'01',tag:'CAPTURE THE JOURNEY',heading:'A real flow, captured as you test.',text:'Use your app naturally. Your actions become the starting point for a test your team can inspect.',image:'03-recording.png',alt:'Bhramastra recording a click in the side panel',note:'A REAL RECORDED ACTION',detail:'Click on “View orders”',href:'/guide/recording',link:'Explore recording'},
 {label:'Check',number:'02',tag:'MAKE EXPECTATIONS CLEAR',heading:'Add a check where it matters.',text:'Check a heading, route, table or PDF so your test describes what should happen—not just what was clicked.',image:'04-checkpoint.png',alt:'Bhramastra checkpoint editor for expected text',note:'CHECKPOINT COMPOSER',detail:'Text equals · expected value',href:'/guide/checkpoints',link:'Explore checkpoints'},
 {label:'Reuse',number:'03',tag:'BUILD ON YOUR WORK',heading:'Make the useful parts reusable.',text:'Save consecutive steps as a block and bring that shared journey into another test case.',image:'26-save-block.png',alt:'Bhramastra Review screen saving consecutive steps as a block',note:'REUSABLE BLOCKS',detail:'Select steps · name the block',href:'/guide/reusable-blocks',link:'Explore reusable blocks'},
 {label:'Review',number:'04',tag:'SHARE THE CONTEXT',heading:'Give the team a clear next step.',text:'Review the case, refine expectations and send it through your team’s approval workflow.',image:'05-review.png',alt:'Bhramastra Review screen with a draft test case',note:'REVIEW BEFORE REUSE',detail:'Draft · steps to verify',href:'/guide/review',link:'Explore review'},
] as const;
export function InteractiveJourney(){
 const [active,setActive]=useState(0);
 const [playing,setPlaying]=useState(true);
 const [visible,setVisible]=useState(false);
 const [reduced,setReduced]=useState(false);
 const [globalPaused,setGlobalPaused]=useState(false);
 const section=useRef<HTMLElement>(null);
 useEffect(()=>{
  const media=window.matchMedia('(prefers-reduced-motion: reduce)');
  const update=()=>setReduced(media.matches); update(); media.addEventListener('change',update);
  const sync=()=>setGlobalPaused(document.documentElement.classList.contains('site-motion-paused'));sync();
  const mutation=new MutationObserver(sync);mutation.observe(document.documentElement,{attributes:true,attributeFilter:['class']});
  const observer=new IntersectionObserver(entries=>setVisible(entries[0]?.isIntersecting??false),{threshold:.2});
  if(section.current)observer.observe(section.current);
  return()=>{media.removeEventListener('change',update);mutation.disconnect();observer.disconnect()};
 },[]);
 useEffect(()=>{
  if(!playing||!visible||reduced||globalPaused)return;
  const timer=window.setInterval(()=>{if(!document.hidden)setActive(i=>(i+1)%states.length)},4200);
  return()=>window.clearInterval(timer);
 },[playing,visible,reduced,globalPaused]);
 const s=states[active];
 const running=playing&&!reduced&&!globalPaused;
 return <section ref={section} className="experience" id="experience"><div className="wrap"><div className="v2-section-label"><span><b>02</b> / SEE IT IN ACTION</span><span>REAL SCREENS. A CLEARER WORKFLOW.</span></div><div className="experience-heading"><div><p className="v2-eyebrow">ONE JOURNEY, MORE POSSIBILITIES</p><h2>Watch a test <span>come to life.</span></h2></div><p>Watch the journey unfold, or select a step to explore at your own pace.</p></div><div className="experience-stage"><div className="experience-stage-grid" aria-hidden="true"/><div className="experience-toolbar"><div className="experience-rail" aria-label="Choose a workflow stage">{states.map((item,i)=><button key={item.label} type="button" className={active===i?'selected':''} onClick={()=>{setActive(i);setPlaying(false)}} aria-pressed={active===i}><span>{item.number}</span><strong>{item.label}</strong><i aria-hidden="true">↗</i></button>)}</div><button className="experience-play" type="button" disabled={reduced||globalPaused} onClick={()=>setPlaying(p=>!p)} aria-pressed={running}>{reduced?'Reduced motion':globalPaused?'Motion paused':playing?'Ⅱ  Pause demo':'▶  Play demo'}</button></div><div className="experience-progress" aria-hidden="true"><i key={`${active}-${running}`} className={running&&visible?'running':''}/></div><div className="experience-content" key={s.label}><div className="experience-copy"><p className="experience-tag"><span/> {s.tag}</p><h3>{s.heading}</h3><p>{s.text}</p><Link href={s.href} className="experience-link">{s.link} <span>↗</span></Link><div className="experience-caption"><span>✳</span><div><b>{s.note}</b><small>{s.detail}</small></div></div></div><div className="experience-visual"><div className="experience-orbit orbit-left"/><div className="experience-orbit orbit-right"/><div className="experience-window"><div><span><i/> BHRAMASTRA / {s.label.toUpperCase()}</span><span>•••</span></div><img src={`/screenshots/${s.image}`} alt={s.alt}/></div><span className="experience-index">FEATURE {s.number} / 04</span></div></div></div><p className="experience-disclaimer">A guided sequence of screenshots captured from the extension.</p></div></section>
}

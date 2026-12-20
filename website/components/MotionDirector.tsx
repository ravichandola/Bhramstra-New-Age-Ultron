'use client';
import { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';

/** Reveal content as it enters view, while keeping it readable without JavaScript. */
export function MotionDirector(){
 const [paused,setPaused]=useState(false);
 const [systemReduced,setSystemReduced]=useState(false);
 const pathname=usePathname();
 useEffect(()=>{
  const reduce=window.matchMedia('(prefers-reduced-motion: reduce)');
  const stored=localStorage.getItem('bhramastra-website-motion');
  setSystemReduced(reduce.matches);
  setPaused(stored==='paused'||reduce.matches);
  const onMotionChange=(event:MediaQueryListEvent)=>{setSystemReduced(event.matches);if(event.matches)setPaused(true)};
  reduce.addEventListener('change',onMotionChange);
  if(!('IntersectionObserver' in window))return ()=>reduce.removeEventListener('change',onMotionChange);
  const nodes=document.querySelectorAll('.v2-intro-layout,.v2-principles>div,.v2-section-heading,.v2-challenge-card,.v2-feature-card,.v2-close-card,.experience-heading,.experience-stage,.guide-page .start-intro,.guide-page .install-step,.guide-page .start-step,.guide-page .value-story,.guide-page .start-end,.guide-page .guide-notes');
  const observer=new IntersectionObserver(entries=>{for(const entry of entries){if(entry.isIntersecting){entry.target.classList.add('motion-arrived');observer.unobserve(entry.target)}}},{threshold:.12,rootMargin:'0px 0px -24px 0px'});
  nodes.forEach(node=>observer.observe(node));
  return ()=>{observer.disconnect();reduce.removeEventListener('change',onMotionChange)};
 },[pathname]);
 useEffect(()=>{document.documentElement.classList.toggle('site-motion-paused',paused);return()=>document.documentElement.classList.remove('site-motion-paused')},[paused]);
 const toggle=()=>setPaused(current=>{const next=!current;localStorage.setItem('bhramastra-website-motion',next?'paused':'playing');return next});
 return <button className="motion-control" type="button" onClick={toggle} disabled={systemReduced} aria-pressed={paused} title={systemReduced?'Reduced motion is enabled in your system settings':paused?'Resume decorative motion':'Pause decorative motion'}><span aria-hidden="true">{paused?'▶':'Ⅱ'}</span><span>{systemReduced?'Reduced motion on':paused?'Resume motion':'Pause motion'}</span></button>;
}

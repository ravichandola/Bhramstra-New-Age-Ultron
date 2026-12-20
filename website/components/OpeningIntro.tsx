'use client';

import { useEffect, useRef, useState } from 'react';
import { playIntro, startBackdrop } from '../../src/features/auth/shieldIntro';
import { ShieldEmblem } from './ShieldEmblem';

/** Reuses the extension's opening scene; its destination is the website's header. */
export function OpeningIntro() {
  const [visible, setVisible] = useState(true);
  const rootRef = useRef<HTMLDivElement>(null);
  const bgRef = useRef<HTMLCanvasElement>(null);
  const fxRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const stageInRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLParagraphElement>(null);
  const slotRef = useRef<HTMLDivElement>(null);
  const skipRef = useRef<() => void>(() => setVisible(false));

  useEffect(() => {
    const { current: root } = rootRef;
    const bg = bgRef.current, fx = fxRef.current, stage = stageRef.current;
    const stageIn = stageInRef.current, title = titleRef.current, logoSlot = slotRef.current;
    if (!root || !bg || !fx || !stage || !stageIn || !title || !logoSlot) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches || localStorage.getItem('bhramastra-website-motion') === 'paused') {
      setVisible(false);
      return;
    }
    const stopBackdrop = startBackdrop(bg, false);
    const intro = playIntro({ root, fx, stage, stageIn, title, logoSlot }, () => setVisible(false));
    skipRef.current = intro.skip;
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') intro.skip(); };
    window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('keydown', onKey); intro.dispose(); stopBackdrop(); };
  }, []);

  useEffect(() => { if (!visible) document.documentElement.classList.add('intro-finished'); }, [visible]);

  if (!visible) return null;
  return <div ref={rootRef} className="shield-login website-intro" aria-label="Bhramastra introduction">
    <div className="sl-grid" aria-hidden="true" />
    <canvas ref={bgRef} className="sl-layer" aria-hidden="true" />
    <div className="sl-vignette" aria-hidden="true" />
    <canvas ref={fxRef} className="sl-layer sl-fx" aria-hidden="true" />
    <button type="button" className="sl-skip" onClick={() => skipRef.current()}>Skip intro</button>
    <div ref={stageRef} className="sl-stage" aria-hidden="true"><div ref={stageInRef} className="sl-stage-in"><ShieldEmblem /></div></div>
    <div className="sl-intro-text" aria-hidden="true"><p ref={titleRef} className="sl-title" /><p className="sl-tag">No bug gets through.</p></div>
    <div ref={slotRef} className="website-intro-destination" aria-hidden="true" />
  </div>;
}

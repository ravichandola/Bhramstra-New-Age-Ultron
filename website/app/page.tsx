import Link from 'next/link';
import { Footer, Header } from '../components/chrome';
import { guides } from './content';
import { OpeningIntro } from '../components/OpeningIntro';
import { InteractiveJourney } from '../components/InteractiveJourney';

const icons = ['◎','✳','▤','▦','⌁','✧','↗','◉','▣','≋','◇','▧','⇄','⌘'];
const challenges = [
  { number:'01', tag:'REUSE', title:'Stop recording the same login. Again.', copy:'Turn common steps into a reusable block. When a flow changes, maintain it in one place.', href:'/guide/reusable-blocks', link:'Explore reusable blocks', visual:'blocks' },
  { number:'02', tag:'SCALE', title:'One journey. More scenarios.', copy:'Run the same test with different data rows, with a separate result for each enabled row.', href:'/guide/data-driven', link:'Explore data-driven tests', visual:'data' },
  { number:'03', tag:'ADAPT', title:'A popup shouldn’t end your run.', copy:'Handle genuinely optional steps and investigate changed elements with useful context.', href:'/guide/resilient-flows', link:'Explore resilient flows', visual:'popup' },
];

export default function Home(){return <>
  <OpeningIntro/><Header/>
  <main className="home-v2">
    <section className="v2-hero">
      <div className="v2-hero-glow" aria-hidden="true"/><div className="v2-hero-grid" aria-hidden="true"/>
      <div className="wrap v2-hero-inner">
        <div className="v2-hero-copy">
          <div className="v2-kicker"><span/> THE WORKSPACE FOR THOUGHTFUL TESTING <b>✳</b></div>
          <h1>Better testing.<br/><span>Less busywork.</span></h1>
          <p>Capture the way you test. Turn real journeys into reusable tests. Give your team the clarity to ship with confidence.</p>
          <div className="v2-actions"><Link className="v2-button primary" href="/guide/getting-started">Get started <span>↗</span></Link><a className="v2-button secondary" href="#experience"><span className="v2-play-icon">▶</span> Watch it work <span>↓</span></a></div>
          <div className="v2-hero-meta"><div><i/> CHROME EXTENSION</div><div><i/> WORKS LOCALLY</div><div><i/> MADE FOR TESTERS</div></div>
        </div>
        <div className="v2-product" aria-label="Preview of the Bhramastra extension">
          <div className="v2-orbit orbit-a"/><div className="v2-orbit orbit-b"/><div className="v2-cross cross-a">✳</div><div className="v2-cross cross-b">✳</div>
          <div className="v2-product-back"><div className="v2-micro-head"><span><i/> YOUR WORKSPACE</span><span>•••</span></div><div className="v2-micro-label">YOUR TESTING JOURNEY</div><div className="v2-micro-title">From an idea<br/>to a <span>repeatable test.</span></div><div className="v2-micro-line"><b>01</b> Record a real journey <i>✓</i></div><div className="v2-micro-line"><b>02</b> Add the checks that matter <i>✓</i></div><div className="v2-micro-line"><b>03</b> Review and reuse <i>↗</i></div><div className="v2-micro-foot">THOUGHTFULLY BUILT FOR QA <span>✳</span></div></div>
          <div className="v2-product-panel"><div className="v2-panel-chrome"><span><i/> RECORDING / PREVIEW</span><span>•••</span></div><img src="/screenshots/03-recording.png" alt="Actual Bhramastra extension showing a recorded action"/><div className="v2-panel-caption">THE REAL EXTENSION <span>↗</span></div></div>
          <div className="v2-float-note"><span>✳</span><div><strong>Every detail matters.</strong><small>Capture the work behind quality.</small></div></div>
          <div className="v2-product-label">A CLOSER LOOK <span> / 01</span></div>
        </div>
      </div>
      <div className="v2-scroll"><span>SCROLL TO EXPLORE</span><i/> ↓</div>
    </section>
    <div className="v2-trust"><div className="wrap"><span>BUILT FOR THE ENTIRE JOURNEY</span><div>RECORD <b>✳</b> REVIEW <b>✳</b> REUSE <b>✳</b> RUN <b>✳</b> SHARE</div><span>YOUR WORK. CONNECTED.</span></div></div>
    <section className="v2-intro wrap" id="approach">
      <div className="v2-section-label"><span><b>01</b> / THE IDEA</span><span>GOOD TESTING DESERVES GOOD TOOLS</span></div>
      <div className="v2-intro-layout"><div><p className="v2-eyebrow">THE CONTEXT IS THE SUPERPOWER</p><h2>Great testing is<br/><span>never just a click.</span></h2></div><div><p>It's the journey you followed, the detail you noticed, and the question you asked along the way.</p><p>Bhramastra helps you keep all of that context—so a good exploratory session becomes something your whole team can build on.</p><Link className="v2-inline-link" href="/guide/getting-started">Meet your workspace <span>↗</span></Link></div></div>
      <div className="v2-principles"><div><span>01 / CAPTURE</span><h3>Explore naturally.</h3><p>Record the journey while you use the application.</p></div><div><span>02 / REFINE</span><h3>Keep the why.</h3><p>Add checks, review the details and make expectations clear.</p></div><div><span>03 / REPEAT</span><h3>Build on your work.</h3><p>Reuse steps, run suites and share useful evidence.</p></div></div>
    </section>
    <InteractiveJourney/>
    <section className="v2-challenges" id="solutions"><div className="wrap"><div className="v2-section-label"><span><b>03</b> / BUILT FOR REAL WORK</span><span>THE THINGS THAT SLOW TEAMS DOWN</span></div><div className="v2-section-heading"><div><p className="v2-eyebrow">A LITTLE LESS REWORK</p><h2>For the messy bits<br/><span>of real testing.</span></h2></div><p>Because recording a test is only the beginning. What happens when the data, the journey, or the interface changes?</p></div><div className="v2-challenge-grid">{challenges.map(c=><Link className="v2-challenge-card" href={c.href} key={c.tag}><div className="v2-card-top"><span>{c.number} / {c.tag}</span><span className="v2-circle-arrow">↗</span></div><div className={`v2-challenge-visual ${c.visual}`} aria-hidden="true">{c.visual==='blocks'?<><span>Sign in</span><i>↗</i><span>Checkout</span><span>Account</span></>:c.visual==='data'?<><span>SCENARIO</span><span>CITY</span><b>01&nbsp; &nbsp; Standard</b><b>Pune</b><b>02&nbsp; &nbsp; Alternate</b><b>Delhi</b></>:<><div className="v2-popup-box"><span>OPTIONAL STEP</span><b>Not now</b><i>✓ &nbsp; Continue when present</i></div></>}</div><div className="v2-card-copy"><h3>{c.title}</h3><p>{c.copy}</p><b>{c.link} <span>↗</span></b></div></Link>)}</div></div></section>
    <section className="v2-feature-section wrap" id="features"><div className="v2-section-label"><span><b>04</b> / EXPLORE THE PLATFORM</span><span>ONE WORKSPACE. MANY WAYS TO TEST.</span></div><div className="v2-section-heading"><div><p className="v2-eyebrow">MEET YOUR TESTING TOOLKIT</p><h2>Everything has<br/><span>its place.</span></h2></div><p>Choose a feature to see why it matters, how to use it, and the real screens you'll find inside Bhramastra.</p></div><div className="v2-feature-grid">{guides.slice(1).map((g,i)=><Link href={`/guide/${g.slug}`} className="v2-feature-card" key={g.slug}><div className="v2-feature-top"><span className="v2-feature-icon">{icons[i]}</span><span className="v2-feature-number">{g.number} / {g.category}</span><span className="v2-feature-arrow">↗</span></div><h3>{g.title}</h3><p>{g.short}</p><div className="v2-feature-bottom"><span>VIEW THE GUIDE</span><span>↗</span></div></Link>)}</div></section>
    <section className="v2-close wrap"><div className="v2-close-card"><div className="v2-close-grid" aria-hidden="true"/><span className="v2-close-star">✳</span><p className="v2-eyebrow">A BETTER WAY TO WORK, TOGETHER</p><h2>Your next good catch<br/><span>starts here.</span></h2><p>Start with one journey. Build a clearer, more repeatable way to test.</p><Link className="v2-button primary" href="/guide/getting-started">Open the getting started guide <span>↗</span></Link><span className="v2-close-index">BHRAMASTRA / FIELD GUIDE</span></div></section>
  </main><Footer/>
</>}

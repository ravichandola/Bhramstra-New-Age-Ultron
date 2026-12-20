import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Footer, Header } from '../../../components/chrome';
import { guides, getGuide } from '../../content';
import { GettingStarted } from '../../../components/GettingStarted';
import { FeatureGuide } from '../../../components/FeatureGuide';
export function generateStaticParams(){return guides.map(g=>({slug:g.slug}));}
export async function generateMetadata({params}:{params:Promise<{slug:string}>}){const {slug}=await params;const g=getGuide(slug);return {title:g?`${g.title} — Bhramastra guide`:'Guide — Bhramastra'};}
export default async function GuidePage({params}:{params:Promise<{slug:string}>}){const {slug}=await params;const guide=getGuide(slug);if(!guide)notFound();const index=guides.indexOf(guide);const next=guides[(index+1)%guides.length];return <><Header/><main className="guide-page"><div className="guide-shell wrap"><aside className="guide-sidebar"><Link href="/" className="back-link">← BACK TO HOME</Link><div className="side-heading">THE FIELD GUIDE <span>✳</span></div><p>A little help for the work you do.</p><nav aria-label="Guide topics">{guides.map(g=><Link key={g.slug} href={`/guide/${g.slug}`} className={g.slug===slug?'current':''}><span>{g.number}</span>{g.title}<b>{g.slug===slug?'↗':''}</b></Link>)}</nav><div className="side-foot">MADE FOR<br/><strong>CURIOUS MINDS ✳</strong></div></aside><article className="guide-main"><div className="guide-breadcrumb"><Link href="/guide/getting-started">THE FIELD GUIDE</Link><span>/</span>{guide.category}</div>{slug === 'getting-started' ? <GettingStarted /> : <FeatureGuide guide={guide} next={next} />}</article></div></main><Footer/></>}

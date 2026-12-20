import type { Metadata } from 'next';
import './styles.css';
import './shield.css';
import { MotionDirector } from '../components/MotionDirector';
export const metadata: Metadata = { title: 'Bhramastra — Thoughtful testing, made visible', description: 'Record, review and repeat your best testing work. Explore Bhramastra and learn how to use it.' };
export default function RootLayout({children}:{children:React.ReactNode}){return <html lang="en"><body>{children}<MotionDirector/></body></html>}

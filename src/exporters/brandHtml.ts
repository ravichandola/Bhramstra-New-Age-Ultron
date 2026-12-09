/**
 * Shared look for every Bhramastra HTML export: one self-contained file (no external assets), the logo's
 * navy and amber, and a print stylesheet so a report can be saved as a PDF for a review meeting.
 */

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** The extension icon, inlined so the exported file has no dependencies. */
export const BRAND_LOGO_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="44" height="44" viewBox="0 0 48 48" role="img" aria-label="Bhramastra logo"><rect x=".5" y=".5" width="47" height="47" rx="12.5" fill="#F5A524"/><g transform="translate(1.5 1.4) scale(.94)"><g fill="none" stroke="#14205C" stroke-width="4.4"><path d="M19 9.6H25.5A6.4 6.4 0 0 1 25.5 22.4H19"/><path d="M19 22.4H27A8 8 0 0 1 27 38.4H19"/></g><polygon points="22,3 11.5,25 17,25 13.5,45 25,21 19.5,21 24.5,3" fill="#FFFFFF" stroke="#F5A524" stroke-width="1.6" stroke-linejoin="round" paint-order="stroke"/></g></svg>`;

export const BRAND_STYLES = `
:root{--navy:#14205C;--navy-2:#1d2d7a;--amber:#F5A524;--ink:#171b2c;--muted:#5b6275;--line:#e3e6ef;--bg:#f4f6fb;--card:#fff;
--high:#c62828;--high-bg:#fdecea;--med:#b26a00;--med-bg:#fff4e0;--low:#2a62c9;--low-bg:#e8f0fe;--ok:#1b7f3b;--ok-bg:#e6f5ea;--code:#0f1530}
*{box-sizing:border-box}
html{-webkit-print-color-adjust:exact;print-color-adjust:exact}
body{margin:0;background:var(--bg);color:var(--ink);font:14px/1.55 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
.wrap{max-width:1040px;margin:0 auto;padding:0 24px 48px}
header.hero{background:linear-gradient(135deg,var(--navy) 0%,var(--navy-2) 100%);color:#fff;padding:28px 0 56px;border-bottom:4px solid var(--amber)}
header.hero .wrap{padding-bottom:0}
.brand{display:flex;align-items:center;gap:12px;margin-bottom:22px}
.brand b{font-size:20px;letter-spacing:.3px}
.brand span{color:#c9d0f5;font-size:12px;display:block;margin-top:-2px}
.hero h1{margin:0 0 6px;font-size:28px;line-height:1.2}
.hero .sub{color:#d6dbf7;overflow-wrap:anywhere}
.meta{display:flex;flex-wrap:wrap;gap:8px;margin-top:16px}
.meta span{background:rgba(255,255,255,.12);border:1px solid rgba(255,255,255,.22);border-radius:999px;padding:3px 11px;font-size:12px}
main{margin-top:-34px}
section{margin-top:26px}
h2{font-size:18px;margin:0 0 12px;color:var(--navy)}
h2 small{font-weight:400;color:var(--muted);font-size:12.5px;margin-left:8px}
h3{font-size:14px;margin:0 0 6px}
.card{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:18px;box-shadow:0 1px 2px rgba(20,32,92,.05)}
.verdict{display:flex;gap:16px;align-items:center;border-left:6px solid var(--muted)}
.verdict .dot{width:44px;height:44px;border-radius:50%;display:grid;place-items:center;font-size:22px;color:#fff;flex:none}
.verdict h2{margin:0;font-size:20px}
.verdict p{margin:2px 0 0;color:var(--muted)}
.v-high{border-left-color:var(--high)}.v-high .dot{background:var(--high)}
.v-med{border-left-color:var(--med)}.v-med .dot{background:var(--med)}
.v-low{border-left-color:var(--low)}.v-low .dot{background:var(--low)}
.v-ok{border-left-color:var(--ok)}.v-ok .dot{background:var(--ok)}
.kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px;margin-top:14px}
.kpi{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:14px}
.kpi .n{font-size:26px;font-weight:700;color:var(--navy);line-height:1.1}
.kpi .l{color:var(--muted);font-size:12px;margin-top:2px}
.kpi .s{font-size:11.5px;color:var(--muted);margin-top:4px}
.bar{display:flex;height:14px;border-radius:7px;overflow:hidden;background:#e9ecf5;margin:10px 0 8px}
.bar i{display:block;height:100%}
.legend{display:flex;flex-wrap:wrap;gap:14px;font-size:12.5px;color:var(--muted)}
.legend b{color:var(--ink)}
.sw{display:inline-block;width:10px;height:10px;border-radius:3px;margin-right:5px;vertical-align:-1px}
.two{display:grid;grid-template-columns:1fr 1fr;gap:14px;align-items:start}
@media(max-width:760px){.two{grid-template-columns:1fr}}
.area{display:flex;justify-content:space-between;gap:10px;padding:7px 0;border-bottom:1px dashed var(--line)}
.area:last-child{border-bottom:0}
.chip{display:inline-block;border-radius:999px;padding:1px 9px;font-size:11px;font-weight:700;letter-spacing:.4px;text-transform:uppercase}
.c-high{background:var(--high-bg);color:var(--high)}.c-medium{background:var(--med-bg);color:var(--med)}.c-low{background:var(--low-bg);color:var(--low)}
.c-pass{background:var(--ok-bg);color:var(--ok)}.c-fail{background:var(--high-bg);color:var(--high)}.c-skipped,.c-restricted,.c-info{background:#eceff6;color:var(--muted)}
.riskbox .rhead{display:flex;justify-content:space-between;align-items:center;gap:10px;margin-bottom:10px}
.riskbox h3{margin:0;font-size:15px}
.rbadge{border-radius:999px;padding:4px 14px;font-weight:700;font-size:13px;color:#fff}
.r-high{background:var(--high)}.r-medium{background:var(--med)}.r-low{background:var(--low)}.r-none{background:var(--ok)}
.scale{display:grid;grid-template-columns:repeat(4,1fr);gap:4px}
.scale .step{background:#e9ecf5;color:var(--muted);text-align:center;padding:7px 4px;font-size:12px;font-weight:600;border-radius:6px}
.scale .step.on{color:#fff;box-shadow:0 0 0 2px #fff,0 0 0 4px currentColor}
.scale .step.on.r-high{background:var(--high);color:#fff;outline:2px solid var(--high);outline-offset:2px}
.scale .step.on.r-medium{background:var(--med);outline:2px solid var(--med);outline-offset:2px}
.scale .step.on.r-low{background:var(--low);outline:2px solid var(--low);outline-offset:2px}
.scale .step.on.r-none{background:var(--ok);outline:2px solid var(--ok);outline-offset:2px}
.drivers{margin:0;padding-left:18px}.drivers li{margin-bottom:3px}
table.heat th[scope=row]{background:#fff;font-weight:600}
td.hm{text-align:center;font-weight:700;width:90px}
td.h-high{background:var(--high);color:#fff}td.h-medium{background:#f6b04a;color:#4a2a00}td.h-low{background:#bcd3fa;color:#12306b}td.h-0{color:#b7bccd}
.issue{border:1px solid var(--line);border-left:5px solid var(--muted);border-radius:10px;padding:14px 16px;margin-bottom:12px;background:var(--card);break-inside:avoid}
.issue.s-high{border-left-color:var(--high)}.issue.s-medium{border-left-color:var(--med)}.issue.s-low{border-left-color:var(--low)}
.issue h3{display:flex;flex-wrap:wrap;gap:8px;align-items:center;font-size:15px}
.issue dl{display:grid;grid-template-columns:120px 1fr;gap:4px 12px;margin:10px 0 0}
.issue dt{color:var(--muted);font-size:12.5px}
.issue dd{margin:0;overflow-wrap:anywhere}
.action{background:#f3f6ff;border:1px solid #dbe4ff;border-radius:8px;padding:8px 10px}
table{border-collapse:collapse;width:100%;background:var(--card);font-size:13px}
th,td{border:1px solid var(--line);padding:7px 9px;text-align:left;vertical-align:top;overflow-wrap:anywhere}
thead th{background:#eef1fa;color:var(--navy);font-size:12px;text-transform:uppercase;letter-spacing:.3px}
tbody tr:nth-child(even){background:#fafbfe}
code,pre{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
code{background:#eef1fa;border-radius:4px;padding:0 4px;font-size:12.5px}
details{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:10px 14px;margin:8px 0}
summary{cursor:pointer;overflow-wrap:anywhere}
.note{color:var(--muted);font-size:12.5px}
.empty{color:var(--muted);font-style:italic}
li{margin-bottom:8px;overflow-wrap:anywhere}
pre.script{background:var(--code);color:#dfe5ff;border-radius:10px;padding:16px;overflow:auto;font-size:12.5px;line-height:1.5;margin:0}
.copy{float:right;background:var(--amber);color:var(--navy);border:0;border-radius:8px;padding:6px 12px;font-weight:700;cursor:pointer}
footer.foot{margin-top:36px;padding-top:14px;border-top:1px solid var(--line);color:var(--muted);font-size:12px;display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap}
@media print{body{background:#fff}.wrap{max-width:none;padding:0 12px}header.hero{padding-bottom:30px}main{margin-top:-18px}
.card,.kpi,.issue,details{box-shadow:none}details>*{display:block}.copy{display:none}a{color:inherit}}
`;

export interface BrandHeaderInput {
  /** Short label under the brand name, e.g. "Exploratory scan report". */
  title: string;
  /** Main line, usually the target. */
  subtitle: string;
  meta: string[];
}

export function brandHeader({ title, subtitle, meta }: BrandHeaderInput): string {
  return `<header class="hero"><div class="wrap">
<div class="brand">${BRAND_LOGO_SVG}<div><b>Bhramastra</b><span>Exploratory QA toolkit</span></div></div>
<h1>${escapeHtml(title)}</h1>
<div class="sub">${escapeHtml(subtitle)}</div>
<div class="meta">${meta.map((item) => `<span>${escapeHtml(item)}</span>`).join('')}</div>
</div></header>`;
}

export function brandFooter(left: string, note = 'Generated by Bhramastra. Findings are observations from an automated run; verify before acting on them.'): string {
  return `<footer class="foot"><span>${escapeHtml(left)}</span><span>${escapeHtml(note)}</span></footer>`;
}

export function htmlDocument(input: { title: string; header: string; body: string; script?: string }): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(input.title)}</title>
<style>${BRAND_STYLES}</style>
</head>
<body>
${input.header}
<main><div class="wrap">
${input.body}
</div></main>${input.script ? `\n<script>${input.script}</script>` : ''}
</body>
</html>`;
}

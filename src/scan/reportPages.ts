/**
 * The scan report's three pages. Without scripts, and in print, they simply follow one another.
 */
export const REPORT_PAGES_STYLE = `<style>
.tabs{display:flex;flex-wrap:wrap;gap:8px;margin:44px 0 18px}
.tabs button{border:1px solid var(--line);background:var(--card);color:var(--ink);border-radius:8px;padding:9px 16px;font:inherit;font-weight:600;cursor:pointer}
.tabs button[aria-selected=true]{background:var(--navy);border-color:var(--navy);color:var(--card)}
.pg{display:inline-block;border:1px solid var(--line);border-radius:6px;padding:0 8px;margin:0 4px 5px 0;font:12px ui-monospace,Menlo,monospace}
td .chip{white-space:nowrap}
.problem{border-top:1px solid var(--line);padding:12px 0 4px}.problem h4{margin:0 0 6px}
@media print{.tabs{display:none}[data-page][hidden]{display:block!important}[data-page]+[data-page]{break-before:page}}
</style>`;

export const REPORT_PAGES_SCRIPT = `(function(){
var tabs=[].slice.call(document.querySelectorAll('.tabs button')),pages=[].slice.call(document.querySelectorAll('[data-page]'));
function show(id){pages.forEach(function(p){p.hidden=p.getAttribute('data-page')!==id});tabs.forEach(function(t){t.setAttribute('aria-selected',String(t.getAttribute('data-tab')===id))})}
tabs.forEach(function(t){t.onclick=function(){show(t.getAttribute('data-tab'));scrollTo(0,0)}});
document.querySelector('.tabs').hidden=false;show('summary');
})();`;

export function reportPages(pages: { id: string; title: string; html: string }[]): string {
  return `${REPORT_PAGES_STYLE}<div class="tabs" role="tablist" hidden>${pages.map((p, i) => `<button type="button" role="tab" data-tab="${p.id}">${i + 1}. ${p.title}</button>`).join('')}</div>${pages
    .map((p) => `<div data-page="${p.id}">${p.html}</div>`)
    .join('')}`;
}

/**
 * A board that moves cards with pointer events only, the way dnd-kit, react-beautiful-dnd and SortableJS's
 * fallback do: no draggable attribute, no HTML5 drag events. The drag starts after the pointer moves 5px; the
 * card follows the pointer; dropping on the top half of a card puts the new card before it.
 */
export const KANBAN = `<!doctype html><title>board</title>
<style>.col{min-height:160px;width:220px;border:1px solid #888;padding:8px;display:inline-block;vertical-align:top}.card{padding:12px;margin:4px 0;background:#eee;cursor:grab;user-select:none}</style>
<div class="col" data-testid="todo"><div class="card" data-testid="card-a">Write spec</div><div class="card" data-testid="card-b">Fix login</div></div>
<div class="col" data-testid="done"><div class="card" data-testid="card-c">Ship</div></div>
<p data-testid="order">-</p>
<script>
const order = () => { document.querySelector('[data-testid=order]').textContent = [...document.querySelectorAll('[data-testid=done] .card')].map((c) => c.textContent).join(' > '); };
let drag = null;
document.addEventListener('pointerdown', (e) => {
  const card = e.target.closest('.card'); if (!card) return;
  drag = { card, x: e.clientX, y: e.clientY, active: false };
});
document.addEventListener('pointermove', (e) => {
  if (!drag) return;
  if (!drag.active && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 5) return;
  drag.active = true;
  Object.assign(drag.card.style, { pointerEvents: 'none', transform: 'translate(' + (e.clientX - drag.x) + 'px,' + (e.clientY - drag.y) + 'px)' });
});
document.addEventListener('pointerup', (e) => {
  if (!drag) return;
  const { card, active } = drag; drag = null;
  Object.assign(card.style, { pointerEvents: '', transform: '' });
  if (!active) return;
  const under = document.elementFromPoint(e.clientX, e.clientY);
  const col = under && under.closest('.col'); if (!col) return;
  const over = under.closest('.card');
  if (over && over !== card) { const r = over.getBoundingClientRect(); col.insertBefore(card, e.clientY < r.top + r.height / 2 ? over : over.nextSibling); }
  else col.appendChild(card);
  order();
});
</script>`;

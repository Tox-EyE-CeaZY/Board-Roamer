/* The Fur Affinity sign-in / quick check, shown inside Board Roamer.
 *
 * Windows: the app draws this panel (title, close, a frame) and the native side lays Fur Affinity's own page over the empty
 * middle (`#fa-hole`), reporting nothing back but cookies. Android draws its own panel natively; the only part used there is
 * the prompt. Elsewhere (macOS, Linux) the page still has a window of its own and the native side never calls this.
 *
 * The native side calls `window.__faModal(mode, label)`:
 *   'open'  show the panel and keep the page on the hole
 *   'need'  a Watch / Unwatch running unseen met a check or sign-in: show a tappable prompt (nothing opens until it is tapped)
 *   'none'  nothing to show
 */
import { h } from './util.js';
import { icon } from './icons.js';
import { isNative } from './titlebar.js';

let panel = null, hole = null, prompt = null, title = null, ro = null;
const post = (m) => { try { window.ipc.postMessage(m); } catch { /* not the desktop app */ } };

function report() {
  if (!hole || panel.hidden) return;
  const r = hole.getBoundingClientRect();
  post(`fa:rect:${Math.round(r.left)}:${Math.round(r.top)}:${Math.round(r.width)}:${Math.round(r.height)}`);
}

function build() {
  if (panel) return;
  title = h('span', { class: 'fam-mode' });
  hole = h('div', { class: 'fam-hole', id: 'fa-hole' });
  const close = h('button', { class: 'fam-x', title: 'Close (Esc)', 'aria-label': 'Close', onclick: () => post('fa:shut'), html: icon('close', 14) });
  panel = h('div', { class: 'fam', hidden: true, role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Fur Affinity' },
    h('div', { class: 'fam-card' },
      h('div', { class: 'fam-bar' }, h('i', { class: 'fam-mark' }), h('b', {}, 'BOARD ROAMER'), title, h('small', {}, 'fur affinity · your sign-in stays on their site'), close),
      h('div', { class: 'fam-body' }, hole)));
  prompt = h('button', { class: 'fa-banner fam-need', hidden: true, onclick: () => fetch('/fa/show', { method: 'POST' }).catch(() => {}) },
    h('i', { html: icon('info', 15) }), h('span', {}, 'Fur Affinity needs you for a moment. ', h('b', {}, 'Tap to open')));
  document.body.append(panel, prompt);
  ro = new ResizeObserver(report);
  ro.observe(hole);
  window.addEventListener('resize', report);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !panel.hidden) { e.preventDefault(); post('fa:shut'); } });
}

export function initFaModal() {
  window.__faModal = (mode, label) => {
    build();
    const open = mode === 'open';
    prompt.hidden = mode !== 'need';
    title.textContent = label ? '/ ' + label : '';
    panel.hidden = !open || !isNative();
    if (open) requestAnimationFrame(() => { report(); setTimeout(report, 120); });
  };
}

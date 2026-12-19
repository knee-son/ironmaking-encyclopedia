/* =====================================================================
   Page chrome and the story controls: panel, steps, toggles, keys
   ---------------------------------------------------------------------
   The page's HTML holds only what must be there before the script runs:
   #loading, and header.title with the <h1> and subtitle <p> (the landing
   page reads those two). mountChrome() adds the rest: the label layer,
   the text panel, the tool bar, the step navigation and the hint.

   A stage (step) is { id, kicker, title, body: [...], facts?, chem?, note?,
   cam: { p, t }, state: { cut?, ...page keys } }. Steps are addressable
   by URL hash (#id). Keys: ← → steps, C cross-section, L labels,
   Space pause (M sound is bound by audio.js).
   ===================================================================== */
import { $ } from './core.js';

const ICON = {
  day: '<svg class="ico" viewBox="0 0 24 24"><circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/></svg>',
  dusk: '<svg class="ico" viewBox="0 0 24 24"><path d="M7 17a5 5 0 0 1 10 0"/><path d="M2.5 17h19M5 21h14M12 5.5v3M4.6 9.6l1.8 1.8M19.4 9.6l-1.8 1.8"/></svg>',
  night: '<svg class="ico" viewBox="0 0 24 24"><path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/></svg>',
};
const NAMES = { day: 'Day', dusk: 'Dusk', night: 'Night' };

/**
 * @param {object} o
 * @param {string[]|null} [o.tod]   time-of-day buttons to show, e.g. ['day', 'dusk', 'night']; null for none
 * @param {string} o.cutTitle       tooltip on the cross-section toggle
 * @param {string} o.cutInfo        HTML for the ⓘ note: what the cross-section shows
 * @param {string} o.navLabel       accessible name of the step navigation
 * @param {boolean} [o.sound]       show the Sound toggle
 */
export function mountChrome({ tod = ['day', 'dusk', 'night'], cutTitle = 'Slice the furnace open (C)', cutInfo, navLabel = 'Steps of the process', sound = true }) {
  const todHTML = tod ? `<div class="seg" role="group" aria-label="Time of day">${tod.map((k) => `<button data-tod="${k}" aria-pressed="false" title="${NAMES[k]}" aria-label="${NAMES[k]}">${ICON[k]}</button>`).join('')}</div>` : '';
  const html = `
<aside id="panel" aria-live="polite"></aside>
<div id="tools">
  <div class="row">
    ${todHTML}
    <div class="xs">
      <button class="tog" id="tCut" aria-pressed="false" title="${cutTitle}">Cross-section</button>
      <button class="ib" id="tCutInfo" aria-label="What the cross-section shows" title="What the cross-section shows" aria-expanded="false" aria-controls="cutInfo"><svg class="ico" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 11v5.5M12 7.6v.1"/></svg></button>
    </div>
    <div class="menu">
      <button class="ib" id="tMore" aria-label="View options" title="View options" aria-expanded="false" aria-controls="moreMenu"><svg class="ico" viewBox="0 0 24 24"><path d="M4 7h10M18 7h2M4 17h4M12 17h8"/><circle cx="16" cy="7" r="2"/><circle cx="10" cy="17" r="2"/></svg></button>
      <div class="drop" id="moreMenu" hidden>
        <button class="tog on" id="tLab" aria-pressed="true"><span>Labels</span><kbd>L</kbd></button>
        <button class="tog" id="tPause" aria-pressed="false"><span>Pause</span><kbd>Space</kbd></button>
        ${sound ? '<button class="tog on" id="tSnd" aria-pressed="true"><span>Sound</span><kbd>M</kbd></button>' : ''}
      </div>
    </div>
  </div>
  <div class="pop" id="cutInfo" role="note" hidden><b>Cross-section</b>${cutInfo}<p>The cut faces are shaded flat. Press C to toggle.</p></div>
</div>
<nav id="nav" aria-label="${navLabel}">
  <button class="arrow" id="prev" aria-label="Previous step"><svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg></button>
  <div id="dots"></div>
  <div id="stepname"></div>
  <button class="arrow" id="next" aria-label="Next step"><svg viewBox="0 0 24 24"><path d="M9 5l7 7-7 7"/></svg></button>
</nav>
<div id="hint">Drag to orbit · scroll to zoom · right-drag to pan</div>`;
  // same order as the hand-written pages: #loading, #labels, the title, then the rest
  const title = $('header.title');
  title.insertAdjacentHTML('beforebegin', '<div id="labels"></div>');
  title.insertAdjacentHTML('afterend', html);
  return $('#panel');
}

/**
 * @param {object} o
 * @param {object[]} o.stages
 * @param {Record<string, object>} o.parts
 * @param {Array<[string, string]>} [o.chem]    equations shown on stages with chem: true
 * @param {object} o.S                          page state; uses S.stage, S.cutT, S.labels, S.paused
 * @param {(cam: object, dur?: number) => void} o.flyTo
 * @param {(cam: object) => void} o.jump
 * @param {HTMLCanvasElement} o.canvas          Space pauses only when the canvas or the page has focus
 * @param {string} [o.partKicker]               kicker above a part's name
 * @param {number} [o.flight]                   seconds for the flight to a step's view
 * @param {(i: number, st: object, s: object) => void} [o.onStage]   applies a step's state to the scene
 */
export function createStoryUI({ stages, parts, chem = [], S, flyTo, jump, canvas, partKicker = 'Part of the site', flight = 2.0, onStage = () => {} }) {
  const panel = $('#panel');
  function renderStage(i) {
    const st = stages[i];
    panel.innerHTML = `<div class="kicker">${st.kicker}</div><h2>${st.title}</h2>${st.body.map((p) => `<p>${p}</p>`).join('')}`
      + (st.facts ? `<div class="facts">${st.facts.map(([b, s]) => `<div class="fact"><b>${b}</b><span>${s}</span></div>`).join('')}</div>` : '')
      + (st.chem ? `<div class="chem">${chem.map(([e, n]) => `<div><span>${e}</span><em>${n}</em></div>`).join('')}</div>` : '')
      + (st.note ? `<div class="note">${st.note}</div>` : '');
    panel.scrollTop = 0;
  }
  function showPart(key) {
    const p = parts[key], st = stages[S.stage];
    panel.innerHTML = `<button class="back" type="button">← Back to ${st.title.charAt(0).toLowerCase() + st.title.slice(1)}</button><div class="kicker">${partKicker}</div><h2>${p.name}</h2>${p.text.map((t) => `<p>${t}</p>`).join('')}`;
    panel.querySelector('.back').addEventListener('click', () => { renderStage(S.stage); flyTo(stages[S.stage].cam); setCut(!!stages[S.stage].state.cut); });
    if (p.cut) setCut(true);
    flyTo(p.cam, 1.6); panel.scrollTop = 0;
  }
  const dotsEl = $('#dots');
  dotsEl.innerHTML = stages.map((s) => `<button type="button" aria-label="${s.kicker}: ${s.title}" title="${s.title}"></button>`).join('');
  const dotBtns = [...dotsEl.querySelectorAll('button')];
  dotBtns.forEach((b, i) => b.addEventListener('click', () => goStage(i)));
  $('#prev').addEventListener('click', () => goStage(Math.max(0, S.stage - 1)));
  $('#next').addEventListener('click', () => goStage(Math.min(stages.length - 1, S.stage + 1)));
  const press = (sel, on) => { const b = $(sel); b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); return b; };
  function setCut(on) { S.cutT = on ? 1 : 0; press('#tCut', on); }
  function setLabels(on) { S.labels = on; press('#tLab', on); }
  function setPause(on) { S.paused = on; press('#tPause', on).firstElementChild.textContent = on ? 'Paused' : 'Pause'; }
  // the view-options dropdown and the cross-section note: one open at a time, closed by a click elsewhere or Escape
  const POPS = [['#tMore', '#moreMenu'], ['#tCutInfo', '#cutInfo']].map(([b, p]) => ({ b: $(b), p: $(p) }));
  function setPop(which) { POPS.forEach((o) => { const on = o === which; o.p.hidden = !on; o.b.setAttribute('aria-expanded', on); }); }
  POPS.forEach((o) => o.b.addEventListener('click', () => setPop(o.p.hidden ? o : null)));
  addEventListener('pointerdown', (e) => { if (!e.target.closest('.menu, .xs, .pop')) setPop(null); });
  addEventListener('keydown', (e) => { if (e.key === 'Escape') setPop(null); });
  $('#tCut').addEventListener('click', () => setCut(S.cutT < 0.5));
  $('#tLab').addEventListener('click', () => setLabels(!S.labels));
  $('#tPause').addEventListener('click', () => setPause(!S.paused));
  addEventListener('keydown', (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key === 'ArrowRight') goStage(Math.min(stages.length - 1, S.stage + 1));
    else if (e.key === 'ArrowLeft') goStage(Math.max(0, S.stage - 1));
    else if (e.key === 'c' || e.key === 'C') setCut(S.cutT < 0.5);
    else if (e.key === 'l' || e.key === 'L') setLabels(!S.labels);
    else if (e.key === ' ' && (e.target === document.body || e.target === canvas)) { e.preventDefault(); setPause(!S.paused); }
  });

  function goStage(i, instant = false) {
    S.stage = i; const st = stages[i], s = st.state;
    setCut(!!s.cut);
    onStage(i, st, s);
    renderStage(i);
    dotBtns.forEach((b, k) => { b.classList.toggle('on', k === i); b.classList.toggle('done', k < i); b.setAttribute('aria-current', k === i ? 'step' : 'false'); });
    $('#stepname').textContent = st.title;
    flyTo(st.cam, instant ? 0 : flight);
    try { history.replaceState(null, '', '#' + st.id); } catch (e) { /* ignore */ }
  }
  // opens on the step named in the URL hash (or the first), and follows later hash changes
  function start() {
    addEventListener('hashchange', () => { const i = stages.findIndex((s) => '#' + s.id === location.hash); if (i >= 0 && i !== S.stage) goStage(i); });
    const startIdx = stages.findIndex((s) => '#' + s.id === location.hash);
    goStage(startIdx >= 0 ? startIdx : 0, true);
    jump(stages[Math.max(startIdx, 0)].cam);
  }
  return { panel, renderStage, showPart, goStage, setCut, setLabels, setPause, start };
}

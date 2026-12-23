/**
 * Stile und Umschalt-Skript für Archiv und Film mit eigenem Layout (seit 16.12.2026). Stehen bewusst als Text hier und
 * werden nur ausgegeben, wenn es eine Layout-Datei gibt (<style is:inline>, <script is:inline>): so bleiben die Seiten
 * ohne Datei Byte für Byte wie vorher (kein Eingriff in ihre Stile und Skripte). Die Klassen der Karten (.card,
 * .card-title, .film, …) kommen aus den Stilen der Seiten selbst; hier nur das Raster und die Anpassungen daran.
 */

import { COLS } from './raster';
import { pageRowStep } from './layout';

/** Raster: 120 Schritte (raster.ts), Schritt u = (Breite + Abstand)/120 in beide Richtungen, Abstand als Rand der Kachel. Die Karte füllt die
 *  Kachel: Bild nimmt den Rest, Beschriftung in natürlicher Höhe darunter. Handy (< 700 px): Kacheln in Lesereihenfolge
 *  untereinander, breite voll, schmale paarweise, Bildteil im Seitenverhältnis ≈ b : h. */
export const ARCH_CSS = `
.arch-grid,.film-grid{--lgap:clamp(0.75rem,0.5rem + 0.6vw,1rem);container-type:inline-size;width:100%}
.arch .cards.cards-lay,.film-grid .films.films-lay{display:grid;grid-template-columns:repeat(${COLS},minmax(0,1fr));gap:0;width:calc(100% + var(--lgap));margin:0 0 calc(-1 * var(--lgap));padding:0}
.arch .cards.cards-lay::after,.film-grid .films.films-lay::after{display:none;content:none}
.arch-grid .cards-lay .lt,.film-grid .films-lay .lt{grid-column:var(--gc);grid-row:var(--gr);min-width:0;min-height:0;flex:none;display:flex;margin:0 var(--lgap) var(--lgap) 0}
.arch-grid .cards-lay .lt .card{display:grid;grid-template-columns:minmax(0,1fr);grid-template-rows:minmax(0,1fr) auto auto;align-content:stretch;width:100%;height:100%;gap:0.45rem}
.arch-grid .cards-lay .lt .card-frame{position:relative;min-height:0;margin:0}
.arch-grid .cards-lay .lt .card-frame picture{position:absolute;inset:0;display:block}
.arch-grid .cards-lay .lt .card-frame img{display:block;width:100%;height:100%;aspect-ratio:auto;object-fit:cover}
.film-grid .films-lay .lt{flex-direction:column;gap:0.45rem}
.film-grid .films-lay .lt .film-link{flex:1 1 0;min-height:0;display:flex;flex-direction:column;gap:0.75rem}
.film-grid .films-lay .lt .frame{position:relative;flex:1 1 0;min-height:0;aspect-ratio:auto}
.film-grid .films-lay .lt .frame picture{position:absolute;inset:0;display:block}
.film-grid .films-lay .lt .frame .frame-img{display:block;width:100%;height:100%;object-fit:cover}
.film-grid .films-lay .lt .frame-fill{position:absolute;inset:0}
[data-arch-unplaced]+.arch-grid,.arch-grid+[data-arch-unplaced]{margin-top:clamp(1.75rem,3vw,3rem)}
.films+.film-grid{margin-top:clamp(2rem,4vw,3.5rem)}
@media (max-width:699.98px){
.arch .cards.cards-lay,.film-grid .films.films-lay{grid-template-columns:repeat(2,minmax(0,1fr));grid-auto-rows:auto;align-items:start;gap:var(--lgap);width:100%;margin:0}
.arch-grid .cards-lay .lt,.film-grid .films-lay .lt{grid-column:span var(--ps);grid-row:auto;display:block;margin:0}
.arch-grid .cards-lay .lt .card{height:auto;grid-template-rows:auto}
.arch-grid .cards-lay .lt .card-frame{aspect-ratio:var(--ar2,var(--ar))}
.film-grid .films-lay .lt{display:flex}
.film-grid .films-lay .lt .film-link{flex:none}
.film-grid .films-lay .lt .frame{flex:none;aspect-ratio:var(--ar2,var(--ar))}
}
@media (min-width:700px){
.arch .cards.cards-lay{grid-auto-rows:calc((100cqi + var(--lgap)) * ${pageRowStep('archiv')} / ${COLS})}
.film-grid .films.films-lay{grid-auto-rows:calc((100cqi + var(--lgap)) * ${pageRowStep('film')} / ${COLS})}
}
`;

/** Archiv: „Alle“ zeigt Layout (und davor die nicht platzierten Alben), ein gewähltes Thema die automatische Anordnung.
 *  Läuft nach dem Filter-Skript der Seite; `window.jdFilter` wird so umhüllt, dass erst umgeschaltet, dann gefiltert und
 *  verteilt wird. Sprungziele (#album-…) gibt es nur am gerade sichtbaren Exemplar einer Karte. Einfaches ES5. */
export const ARCH_SCRIPT = `(function () {
  var root = document.querySelector('[data-arch]');
  if (!root) return;
  var unplaced = root.querySelectorAll('[data-arch-unplaced]');
  var grid = root.querySelector('[data-arch-grid]');
  var auto = root.querySelector('[data-arch-auto]');
  var buttons = document.querySelectorAll('.filter [data-thema]');
  var valid = {};
  for (var b = 0; b < buttons.length; b++) valid[buttons[b].getAttribute('data-thema')] = true;
  function ids() {
    var els = root.querySelectorAll('[data-aid]');
    for (var i = 0; i < els.length; i++) els[i].removeAttribute('id');
    for (var j = 0; j < els.length; j++) if (!els[j].closest('[data-arch-unplaced],[data-arch-grid],[data-arch-auto]').hidden) els[j].id = els[j].getAttribute('data-aid');
  }
  function mode(slug) {
    var all = !slug || !valid[slug];
    for (var u = 0; u < unplaced.length; u++) unplaced[u].hidden = !all;
    grid.hidden = !all;
    auto.hidden = all;
    ids();
  }
  var orig = window.jdFilter;
  if (orig) {
    window.jdFilter = function (slug) {
      mode(slug);
      orig(slug);
    };
  }
  mode(new URLSearchParams(location.search).get('thema') || '');
})();`;

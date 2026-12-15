/*!
 * Copyright 2026, MHP Management und IT-Beratung GmbH and contributors.
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *     http://www.apache.org/licenses/LICENSE-2.0
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

/**
 * „Sticky“: Erreicht die Leiste beim Scrollen die Unterkante der Kopfzeile
 * (Hauptmenü), bleibt sie darunter stehen – bis ans Ende der Seite
 * (Vorgabe 27.11.2026).
 *
 * Nicht mit `position: sticky`: das klebt nur innerhalb des Elternkastens,
 * und der ist hier der Abschnitt des Content Designers – die Leiste schöbe
 * sich mit dessen Ende wieder aus dem Bild. Stattdessen steht die Leiste
 * dann `position: fixed` unter der gemessenen Kopfzeile
 * (`measureChromeHeight`), und ein Platzhalter an ihrer Stelle hält ihre
 * Höhe, damit die Seite darunter nicht springt.
 *
 * Gerechnet wird synchron im Scroll-Ereignis, nicht im nächsten Bild: das
 * offene Dropdown legt sich im selben Ereignis unter die Leiste
 * (`menu-dropdown.tsx`) und muss ihre neue Lage schon sehen. Der Hook hängt
 * sich beim Einhängen der Leiste an, also vor jedem Dropdown.
 *
 * Steht ein Vorfahre mit `transform`, `filter` oder `contain`, ist er statt
 * des Fensters der Bezugskasten für `fixed` – und rollt mit der Seite. Das
 * alte Staffbase-UI setzt auf `#content` ein wirkungsloses
 * `transform: matrix(1, 0, 0, 1, 0, 0)` (gemessen 27.11.2026). Solche
 * Einheits-Transformationen schaltet der Hook für die Dauer des Anklebens ab
 * (`transform: none`, sichtbar ändert sich nichts). Bleibt ein echter
 * Bezugskasten, wird sein Versatz bei jedem Scrollen neu gemessen und
 * herausgerechnet.
 *
 * Gestapelt wird über `z-index`, nicht im Top Layer: Im Top Layer lag die
 * Leiste auch über Haupt- und Untermenüs von Staffbase, die keinen Top Layer
 * nutzen (gemeldet 09.12.2026). Im alten UI steckt der Block in Hüllen mit
 * `position: relative; z-index: 1`, die folgenden Blöcke (gleicher
 * `z-index`, später im Dokument) malten über die Leiste (gemeldet 27.11. und
 * 03.12.2026). Für die Dauer des Anklebens hebt der Hook diese Hüllen auf
 * den `z-index` der Leiste – genau die innerhalb des eigenen Blocks
 * (`sb-custom-block`), bis einschließlich dessen äußerster Hülle. Hüllen um
 * den ganzen Seiteninhalt (`.shadow-wrapper`) bleiben, wie sie sind: auf 50
 * gehoben malte der Inhalt über Staffbases Bearbeiten-Toolbar (z 2, gemeldet
 * 01.12.2026). Kopfzeile (210) und Megamenü (102) des alten UIs liegen
 * darüber, ebenso Kopfzeile und Menüs des neuen UIs.
 *
 * Fläche und Linie der angeklebten Leiste laufen über die ganze
 * Fensterbreite (`::before` in `styles/navigation-menu.scss`); der Hook
 * reicht dafür den Abstand zur linken Fensterkante und die Breite des
 * Fensters ohne Scrollleiste als Eigenschaften durch.
 *
 * Im Studio bleibt die Leiste im Fluss: dort rollt die Leinwand unter der
 * Werkzeugleiste des Studios, die keine Kopfzeile der Seite ist.
 */

import { RefObject, useEffect } from "react";

import { measureChromeHeight } from "@shared/staffbase-chrome";
import { registerStickyBar } from "@shared/sticky-bars";

/** Die Klasse der angeklebten Leiste (`styles/navigation-menu.scss`). */
export const STUCK_CLASS = "man-nav--stuck";

const STUDIO_PATH = /^\/studio(\/|$)/;

/** Ob die Leiste ankleben soll: sobald ihr Platz unter die Kopfzeile rückt. */
export function shouldStick(placeholderTop: number, chromeBottom: number): boolean {
  return placeholderTop < chromeBottom;
}

interface Offset {
  x: number;
  y: number;
}

const STYLED = ["top", "left", "width", "--man-nav-band-left", "--man-nav-band-width"] as const;

const IDENTITY = /^matrix\(1, 0, 0, 1, 0, 0\)$|^matrix3d\(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1\)$/;

/** Die Hülle, in die Staffbase einen Custom-Block einhängt. */
const BLOCK_BOUNDARY = "SB-CUSTOM-BLOCK";

/** Der `z-index` der angeklebten Leiste (`styles/navigation-menu.scss`). */
export const STUCK_Z_INDEX = 50;

/** Der nächste Vorfahre, auch über die Grenze eines Shadow Roots hinweg. */
function parentOf(element: Element): Element | null {
  if (element.parentElement !== null) return element.parentElement;
  const root = element.getRootNode();
  return root instanceof ShadowRoot ? root.host : null;
}

/** Setzt `property` mit `!important`; gibt das Zurücksetzen zurück. */
function override(element: HTMLElement, property: string, value: string): () => void {
  const previous = element.style.getPropertyValue(property);
  const priority = element.style.getPropertyPriority(property);
  element.style.setProperty(property, value, "important");
  return () => {
    if (previous === "") element.style.removeProperty(property);
    else element.style.setProperty(property, previous, priority);
  };
}

/**
 * Räumt den Vorfahren aus dem Weg, was die feste Leiste festhält:
 * wirkungslose Transformationen (Bezugskasten, bis zur Wurzel) und
 * Stapelkontexte unter dem `z-index` der Leiste (nur innerhalb des eigenen
 * Blocks). Gibt das Zurücksetzen zurück.
 */
function freeAncestors(bar: HTMLElement): () => void {
  const restores: Array<() => void> = [];
  let inBlock = true;
  for (let node = parentOf(bar); node instanceof HTMLElement; node = parentOf(node)) {
    if (node.tagName === BLOCK_BOUNDARY) inBlock = false;
    const style = getComputedStyle(node);
    if (IDENTITY.test(style.transform)) restores.push(override(node, "transform", "none"));
    if (!inBlock || style.position === "static") continue;
    const zIndex = Number.parseInt(style.zIndex, 10);
    if (!Number.isNaN(zIndex) && zIndex < STUCK_Z_INDEX) {
      restores.push(override(node, "z-index", String(STUCK_Z_INDEX)));
    }
  }
  return () => restores.forEach((restore) => restore());
}

function release(placeholder: HTMLElement, bar: HTMLElement): void {
  bar.classList.remove(STUCK_CLASS);
  for (const property of STYLED) bar.style.removeProperty(property);
  placeholder.style.removeProperty("height");
}

function place(bar: HTMLElement, top: number, left: number, width: number, offset: Offset): void {
  bar.style.top = `${top - offset.y}px`;
  bar.style.left = `${left - offset.x}px`;
  bar.style.width = `${width}px`;
  // Das Band steht relativ zur Leiste; die steht im Fenster bei `left`.
  bar.style.setProperty("--man-nav-band-left", `${-left}px`);
  bar.style.setProperty("--man-nav-band-width", `${document.documentElement.clientWidth || window.innerWidth}px`);
}

/**
 * Lässt `bar` beim Scrollen unter der Kopfzeile stehen; `placeholder` ist
 * der Kasten an ihrer Stelle im Fluss.
 *
 * @param enabled falsch, wenn die Redaktion „Sticky“ ausgeschaltet hat, und
 * in der Vorschau des Fensters „Startpunkt wählen“.
 */
export function useSticky(
  placeholderRef: RefObject<HTMLElement | null>,
  barRef: RefObject<HTMLElement | null>,
  enabled: boolean,
): void {
  useEffect(() => {
    const placeholder = placeholderRef.current;
    const bar = barRef.current;
    if (!enabled || placeholder === null || bar === null) return undefined;
    if (STUDIO_PATH.test(window.location.pathname)) return undefined;

    let offset: Offset | null = null;
    let restoreAncestors: (() => void) | null = null;
    // Sprünge anderer Widgets (Anker-Navigation) rechnen die Leiste ein.
    const unregister = registerStickyBar(placeholder);

    const unstick = (): void => {
      if (offset === null) return;
      release(placeholder, bar);
      restoreAncestors?.();
      restoreAncestors = null;
      offset = null;
    };

    const update = (): void => {
      const slot = placeholder.getBoundingClientRect();
      const chrome = measureChromeHeight();
      // Ein ausgeblendeter Block (Breite 0) klebt nicht.
      if (slot.width === 0 || !shouldStick(slot.top, chrome)) {
        unstick();
        return;
      }
      if (offset === null) {
        placeholder.style.height = `${slot.height}px`;
        restoreAncestors = freeAncestors(bar);
        bar.classList.add(STUCK_CLASS);
        offset = { x: 0, y: 0 };
      } else {
        placeholder.style.height = `${bar.offsetHeight}px`;
      }
      // Ein verbliebener Bezugskasten kann mitrollen: Abweichung jedes Mal
      // nachmessen und ausgleichen.
      place(bar, chrome, slot.left, slot.width, offset);
      const actual = bar.getBoundingClientRect();
      offset = { x: offset.x + actual.left - slot.left, y: offset.y + actual.top - chrome };
      place(bar, chrome, slot.left, slot.width, offset);
    };

    // Ändert sich die Fensterbreite, kann sich auch der Bezugskasten verschoben haben.
    const remeasure = (): void => {
      unstick();
      update();
    };

    update();
    window.addEventListener("scroll", update, { capture: true, passive: true });
    window.addEventListener("resize", remeasure);
    return () => {
      window.removeEventListener("scroll", update, { capture: true });
      window.removeEventListener("resize", remeasure);
      unregister();
      release(placeholder, bar);
      restoreAncestors?.();
    };
  }, [placeholderRef, barRef, enabled]);
}

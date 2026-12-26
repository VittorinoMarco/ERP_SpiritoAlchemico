/**
 * Sul telefono le tabelle diventano card (vedi app.css, classe `.rtable`).
 * L'azione copia il titolo di colonna su ogni cella, anche per le righe caricate dopo.
 */
export function cardTables(node: HTMLElement) {
  const label = () => {
    for (const table of node.querySelectorAll('table')) {
      const heads = [...table.querySelectorAll('thead tr:last-child th')].map((th) => th.textContent?.trim() ?? '');
      if (!heads.length) continue;
      table.classList.add('rtable');
      for (const row of table.querySelectorAll('tbody tr')) {
        let titled = false;
        [...row.children].forEach((cell, i) => {
          const td = cell as HTMLTableCellElement;
          if (td.colSpan > 1) return;
          const name = heads[i] ?? '';
          const hasText = !!td.textContent?.trim();
          // La prima colonna con testo fa da titolo della card.
          if (!titled && name && hasText) {
            titled = true;
            if (!td.hasAttribute('data-title')) td.setAttribute('data-title', '');
            td.removeAttribute('data-label');
            return;
          }
          td.removeAttribute('data-title');
          if (name && td.getAttribute('data-label') !== name) td.setAttribute('data-label', name);
        });
      }
    }
  };
  label();
  const observer = new MutationObserver(label);
  observer.observe(node, { childList: true, subtree: true, characterData: true });
  return { destroy: () => observer.disconnect() };
}

/**
 * Menu rows follow the header from the right: Date, Language, then parameters
 * from right to left. Pass parameters in their left-to-right header order.
 * Each entry is a name on the left and its control on the right.
 *
 * @param {{ date?: unknown, language?: unknown, parameters?: { name: string, value: unknown }[] }} spec
 * @returns {{ name: string, value: unknown }[]}
 */
export function gameConfigEntries({ date = null, language = null, parameters = [] } = {}) {
  const entries = [];
  if (date != null) entries.push({ name: 'Date', value: date });
  if (language != null) entries.push({ name: 'Language', value: language });
  const items = [];
  for (const parameter of parameters) {
    if (!parameter || parameter.value == null || !parameter.name) continue;
    items.push({ name: parameter.name, value: parameter.value });
  }
  entries.push(...items.reverse());
  return entries;
}

/**
 * @param {HTMLElement} container
 * @param {{ date?: Node | null, language?: Node | null, parameters?: { name: string, value: Node | null }[] }} spec
 */
export function renderGameConfig(container, spec) {
  container.classList.add('game-config');
  const entries = gameConfigEntries(spec);
  const rows = [...container.children];
  const current = rows.length === entries.length && entries.every((entry, index) => {
    const row = rows[index];
    const value = row?.querySelector(':scope > .game-config-value');
    return row?.querySelector(':scope > .game-config-name')?.textContent === entry.name
      && value?.firstChild === entry.value;
  });
  if (current) return container;
  container.replaceChildren();
  for (const entry of entries) {
    const row = document.createElement('div');
    row.className = 'game-config-row';
    const name = document.createElement('span');
    name.className = 'game-config-name';
    name.textContent = entry.name;
    const value = document.createElement('div');
    value.className = 'game-config-value';
    if (entry.value instanceof Node) value.append(entry.value);
    row.append(name, value);
    container.append(row);
  }
  return container;
}

/** @type {WeakMap<HTMLElement, { date: { node: Node, home: HTMLElement | null }, language: { node: Node, home: HTMLElement | null }, parameters: { name: string, node: Node, home: HTMLElement | null }[] }>} */
const registry = new WeakMap();

function bound(node) {
  return { node, home: node?.parentElement || null };
}

/**
 * Register the controls a non-React game passes into the shared configuration.
 * Homes are the elements the controls sit in while they are shown inline.
 * @param {HTMLElement} bar
 * @param {{ date: Node, language: Node, parameters: { name: string, value: Node }[] }} spec
 */
export function defineGameConfig(bar, spec) {
  if (!bar) return;
  registry.set(bar, {
    date: bound(spec.date),
    language: bound(spec.language),
    parameters: (spec.parameters || []).map((parameter) => ({
      name: parameter.name,
      ...bound(parameter.value),
    })),
  });
}

function restore(item) {
  if (!item?.node || !item.home) return;
  if (item.node.parentElement !== item.home) item.home.append(item.node);
}

/**
 * Move hidden configuration controls into the menu, in Date, Language, parameters order.
 * @param {HTMLElement} bar
 * @param {{ date: boolean, language: boolean, parameters: boolean }} hidden
 * @returns {boolean}
 */
export function applyRegisteredGameConfig(bar, hidden) {
  const spec = registry.get(bar);
  if (!spec) return false;
  const menu = bar.querySelector('[data-header-def-menu]');
  if (!menu) return false;
  if (!hidden.date) restore(spec.date);
  if (!hidden.language) restore(spec.language);
  if (!hidden.parameters) spec.parameters.forEach(restore);
  renderGameConfig(menu, {
    date: hidden.date ? spec.date.node : null,
    language: hidden.language ? spec.language.node : null,
    parameters: hidden.parameters
      ? spec.parameters.map((parameter) => ({ name: parameter.name, value: parameter.node }))
      : [],
  });
  return true;
}

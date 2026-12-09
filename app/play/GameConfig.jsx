import { gameConfigEntries } from './game-config.js';

/**
 * Shared configuration list. Menu order follows the header from the right.
 * Names are on the left, values on the right.
 * @param {{
 *   date?: import('react').ReactNode,
 *   language?: import('react').ReactNode,
 *   parameters?: { name: string, value: import('react').ReactNode }[],
 *   menu?: boolean,
 *   className?: string,
 * }} props
 */
export function GameConfig({ date = null, language = null, parameters = [], menu = false, className = '' }) {
  const entries = gameConfigEntries({ date, language, parameters });
  const classes = ['game-config', menu ? 'header-def-menu' : '', className].filter(Boolean).join(' ');
  return (
    <div
      className={classes}
      data-header-def-menu={menu ? '' : undefined}
      role="menu"
      aria-label="Configuration"
    >
      {entries.map((entry, index) => (
        <div className="game-config-row" key={`${entry.name}-${index}`}>
          <span className="game-config-name">{entry.name}</span>
          <div className="game-config-value">{entry.value}</div>
        </div>
      ))}
    </div>
  );
}

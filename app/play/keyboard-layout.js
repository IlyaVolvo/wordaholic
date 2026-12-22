/**
 * @param {string[][]} layout
 * @param {{ enter: { position: string, row?: number }, backspace: { position: string, row?: number } }} actions
 */
export function keyboardSizing(layout, actions) {
  let maxRowKeys = 1;
  const widths = [];
  const shows = (action, row) =>
    action.position !== 'none' && (action.row ?? layout.length - 1) === row;

  layout.forEach((row, rowIndex) => {
    const hasEnter = shows(actions.enter, rowIndex);
    const count = row.length + Number(hasEnter) + Number(shows(actions.backspace, rowIndex));
    maxRowKeys = Math.max(maxRowKeys, count);
    if (count > 0) {
      widths.push(
        `calc((100cqi - ${count - 1} * var(--kb-gap)${hasEnter ? ' - 2 * var(--space-xs)' : ''}) / ${count})`
      );
    }
  });

  return {
    maxRowKeys,
    mobileKeyWidth: widths.length ? `min(${widths.join(', ')})` : '100cqi',
  };
}

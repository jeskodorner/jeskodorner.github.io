/** Kleine Helfer für die Dialoge des Editors */
export function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> & { cls?: string } = {}, ...children: (Node | string)[]) {
  const node = document.createElement(tag);
  const { cls, ...rest } = props;
  if (cls) node.className = cls;
  Object.assign(node, rest);
  node.append(...children);
  return node;
}
export const button = (text: string, onclick: () => void, cls = 'ge-btn') => el('button', { type: 'button', cls, onclick, textContent: text });
export const field = (label: string, input: Node, hint?: Node | string) =>
  el('label', { cls: 'ge-field' }, el('span', { textContent: label }), input, ...(hint ? [typeof hint === 'string' ? el('small', { cls: 'ge-muted', textContent: hint }) : hint] : []));
export const check = (label: string, checked: boolean, onchange: (v: boolean) => void) => {
  const input = el('input', { type: 'checkbox', checked });
  input.onchange = () => onchange(input.checked);
  return el('label', { cls: 'ge-check' }, input, el('span', { textContent: label }));
};
/** Breiter Dialog mit Kopf, Inhalt (scrollt) und Knopfzeile */
export function dialog(id: string, title: string) {
  const body = el('div', { cls: 'ge-panel-body' });
  const foot = el('div', { cls: 'ge-dialog-buttons' });
  const status = el('p', { cls: 'ge-status' });
  status.setAttribute('role', 'status');
  const node = el('dialog', { id, cls: 'ge-dialog ge-dialog--wide' }, el('div', { cls: 'ge-panel' }, el('h2', { textContent: title }), body, status, foot));
  document.body.append(node);
  return {
    node,
    body,
    foot,
    say(text: string, kind: '' | 'ok' | 'err' = '') {
      status.textContent = text;
      status.className = `ge-status${kind ? ` is-${kind}` : ''}`;
    },
  };
}

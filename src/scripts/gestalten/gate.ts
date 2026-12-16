/**
 * PIN-Sperre vor dem Layout-Editor (/gestalten/, seit 16.12.2026).
 *
 * ACHTUNG: Das ist nur ein Sichtschutz, kein echter Schutz. Jeder, der den Seitentext liest, kann die Sperre umgehen.
 * Den eigentlichen Schutz bildet der GitHub-Schlüssel: Ohne ihn kann niemand etwas speichern oder löschen.
 *
 * Im Code steht nur der SHA-256-Hash der PIN (hex), nie die PIN selbst. Eingabe: Groß-/Kleinschreibung und Leerzeichen am
 * Rand werden ignoriert. Stimmt die PIN, merkt sich der Browser den Hash in localStorage (nicht erneut fragen);
 * „Sperren“ löscht den Eintrag wieder.
 */
const HASH = '0869a908426ef0462e864c8cd0fa9bf2e81a51e3b65c26ed2137b165fa325056';
const KEY = 'jd-gestalten-pin';

const sha256 = async (text: string) => {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
};
const stored = () => {
  try {
    return localStorage.getItem(KEY) ?? '';
  } catch {
    return '';
  }
};

const body = document.body;
const form = document.getElementById('ge-gate-form') as HTMLFormElement;
const input = document.getElementById('ge-gate-input') as HTMLInputElement;
const msg = document.getElementById('ge-gate-msg') as HTMLElement;
let msgTimer: number | undefined;

function show(open: boolean) {
  body.classList.toggle('ge-locked', !open);
  body.classList.toggle('ge-ask-pin', !open);
  if (!open) input.focus();
  else window.dispatchEvent(new Event('resize'));
}

show(stored() === HASH);

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const h = await sha256(input.value.trim().toLowerCase());
  input.value = '';
  if (h !== HASH) {
    msg.textContent = 'Falsche PIN';
    window.clearTimeout(msgTimer);
    msgTimer = window.setTimeout(() => (msg.textContent = ''), 2500);
    return;
  }
  try {
    localStorage.setItem(KEY, h);
  } catch {
    /* ohne Speicher: gilt nur bis zum Neuladen */
  }
  msg.textContent = '';
  show(true);
});

document.getElementById('ge-lock')?.addEventListener('click', () => {
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* nichts zu tun */
  }
  show(false);
});

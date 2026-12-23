/**
 * Familienbereich: Link prüfen (Schlüssel hinter #), Index öffnen, dann ansehen oder hochladen.
 * Der Schlüssel bleibt im Arbeitsspeicher: nicht gespeichert, nicht geloggt, an keinen Server geschickt.
 */
import { de } from '../../i18n/de';
import { DATA_DIR, decryptIndex, importKey, parseHash, type Index } from '../../lib/familie-krypto';

const f = de.familie;
const root = document.querySelector<HTMLElement>('[data-fam]')!;
const title = root.querySelector<HTMLElement>('[data-title]')!;
const msg = root.querySelector<HTMLElement>('[data-msg]')!;
const content = root.querySelector<HTMLElement>('[data-content]')!;

async function start() {
  const link = parseHash(location.hash);
  if (!link) {
    msg.textContent = f.locked;
    return;
  }
  msg.textContent = f.loading;
  let data: Uint8Array<ArrayBuffer>;
  try {
    const res = await fetch(`/${DATA_DIR}/index.bin`, { cache: 'no-store' });
    if (!res.ok) throw new Error(String(res.status));
    data = new Uint8Array(await res.arrayBuffer());
  } catch {
    msg.textContent = f.loadFailed;
    return;
  }
  let key: CryptoKey;
  let index: Index;
  try {
    key = await importKey(link.key);
    index = await decryptIndex(key, data);
  } catch {
    msg.textContent = f.locked;
    return;
  }
  msg.textContent = '';
  title.classList.remove('visually-hidden');
  try {
    if (link.upload) (await import('./upload')).showUpload(content, key, link.key);
    else (await import('./ansicht')).showPosts(content, key, index);
  } catch {
    msg.textContent = f.loadFailed;
  }
}

// Der Sprunglink würde den Schlüssel aus der Adresse werfen (#main): selbst springen
document.querySelector('.skip-link')?.addEventListener('click', (e) => {
  e.preventDefault();
  document.getElementById('main')?.focus();
});
// Anderer Link im selben Tab (z. B. …/neu): neu aufbauen
window.addEventListener('hashchange', () => location.reload());

void start();

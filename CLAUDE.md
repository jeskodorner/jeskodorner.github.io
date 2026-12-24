# Übergabe für neue Chats (Stand 23.12.2026)

Foto-/Film-Portfolio von Jesko Dorner. Astro 7, statisch, GitHub Pages, live auf https://jeskodorner.de
(Repo `jeskodorner/jeskodorner.github.io`, Branch `main`). Ausführliche Doku: `README.md` (Inhaltsverzeichnis oben).
Mit Jesko einfach auf Deutsch reden, Ergebnis zuerst.

## Feste Regeln
- **Nie selbst pushen.** Jesko lädt mit GitHub Desktop hoch: Fetch → Pull origin → Push origin.
- **Am Ende jeder Arbeit immer zum Pushen vorbereiten** (Jeskos Wunsch, 23.12.2026): Prüfungen grün, alles committet,
  `origin/main` geholt und eingearbeitet, dann GitHub Desktop mit dem Projekt öffnen (`open -a "GitHub Desktop" .`) – er klickt nur noch Push.
- **Vor jeder Arbeit zuerst holen:** `git fetch && git merge --ff-only origin/main` – CMS und Layout-Editor
  committen direkt auf `main`. Bei Abweichung rebasen, CMS-Inhalte (Titel, Texte, Adressen) nie überschreiben.
- Commits: `git -c user.email=340350180+jeskodorner@users.noreply.github.com commit …`,
  Nachricht endet mit `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Vor großen Umbauten alten Stand taggen: `alte-version-vor-…-dez`.
- Keine Passwörter/Codes ins Repo (`.env`, `alben.local.json` bleiben ungetrackt). Editor-PIN nur als SHA-256-Hash.
  Jeskos GitHub-Schlüssel nie anfassen; in Tests nie echtes api.github.com, nur fetch-Mock.
- Nicht committen: `.agents/`, `.codex/`, `.github/hooks/`, `skills-lock.json`, `.impeccable/`.
- Von Jesko geschriebene Texte nie ersetzen. Layout-Dateien in `src/data/layouts/` nie ändern (gestaltet Jesko unter /gestalten/).
- Gestaltung: Varianten zeigen, Jesko entscheidet. Titel nur per CSS in Großbuchstaben. Keine „Vibe-Coding“-Schriften.
- Arbeit an Unteragenten geben (`haiku-sucher` suchen, `sonnet-helfer` umsetzen/Browser prüfen); Ergebnis selbst ansehen.

- **Familienbereich `/familie/`** (README §14): verschlüsselt in `public/familie-daten/` (per Browser committet, nie von Hand
  ändern), Links in `Familien-Links.local.txt` (ungetrackt, Schlüssel nie ausgeben oder ins Repo). Nirgends verlinken.

- **Editor `/gestalten/`** (README §15) schreibt per Browser direkt auf `main`: Layouts (Raster 120 Schritte, `version: 2`; alte 12er-Dateien
  bleiben gültig), Handy-Sortierung (`handy`), Album-Einstellungen, Uploads und neue Alben (`src/scripts/gestalten/`).
- **Videos** werden im Browser verkleinert (`src/scripts/medien/video.ts`, höchstens 40 MB, ohne Ort). Alben: Feld `videos` in `index.md`,
  Dateien in `public/videos/` und `src/assets/videos/`.

## Prüfen
- `node --test tests/*.test.ts` → alles grün. `astro check` und Bau nicht gleichzeitig starten.
- `npx astro check` → 0 errors
- Bauen (manchmal flackert es, darum 3 Versuche):
  `for n in 1 2 3; do npx astro build > "$TMPDIR/b.log" 2>&1 && echo ok && break || sleep 20; done`
- Vorschau: `.claude/launch.json` → `astro-preview` (Port 4322).

## Wichtig zu wissen
- **Album-Adresse** = `slug:` in `src/content/galleries/<ordner>/index.md`, soll dem Titel entsprechen
  (klein, Bindestriche, ä→ae). Layouts hängen am **Ordnernamen**, nicht am Slug. Ändert sich ein Slug:
  `node scripts/slug-history.mjs` → `src/content/alte-adressen.json` → alte Adressen leiten automatisch weiter.
- **„Nur per Link“-Alben** (`visibility: unlisted`, Adresse `/g/…`) brauchen einen Zufallsteil im Slug
  (z. B. `hochzeit-x7k2p9`), sonst bricht der Build ab; fehlt er nach dem CMS, ergänzt ihn `scripts/fix-cms.mjs` beim Bauen. Ihre geheime Adresse darf nirgends öffentlich auftauchen.
- **Archiv-Seite**: immer automatisch (`src/lib/archiv-auto.ts`, Website und Editor gleich); `_archiv.json` enthält nur Jeskos
  eigene Karten (`automatik: true`), am Handy gelten echte Fotoformate statt der Laptop-Größen.
- **Film-Adresse** = Dateiname in `src/content/films/`; `src/data/layouts/_film.json` verweist darauf.
- **Archiv-Themen**: `src/lib/themen.ts`, Enum in `src/content.config.ts`, Auswahl in `.pages.yml` –
  `portraits-mode`, `events-auftraege`, `reisen`, `street`. Alle drei Stellen gleich halten.
- Portfolio-Klick führt direkt ins Album; `/mappe/<slug>/` leitet nur noch weiter.
- Teilen-Bilder: `src/lib/og.ts` (Foto randlos, Name/Titel klein unten; Seiten ohne Foto dunkel mit großem Namen).
- Favicon: `public/favicon.svg|ico`, `apple-touch-icon.png` (blaue Kugel aus Jeskos Screenshot).
- Originalfotos liegen in `photos-source/` (3,4 GB, ungetrackt) – nicht löschen.

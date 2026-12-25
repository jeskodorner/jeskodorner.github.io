/**
 * Angaben zu den YouTube- und Vimeo-Videos der Filmseiten für Google (strukturierte Daten „VideoObject“ in
 * src/pages/film/[slug].astro). Google verlangt das Datum, an dem das Video hochgeladen wurde; von YouTube
 * abgelesen am 25.12.2026. Ein neuer Film ohne Eintrag hier funktioniert normal, nur ohne diese Angabe.
 */
export const VIDEO_DATEN: Record<string, { hochgeladen: string; dauer: string }> = {
  '1257943542': { hochgeladen: '2026-12-25', dauer: 'PT4M1S' }, // Innehalten (Vimeo)
  '1257943162': { hochgeladen: '2026-12-25', dauer: 'PT1M57S' }, // Kunst KEL – Malerei (Vimeo)
  '1257943107': { hochgeladen: '2026-12-25', dauer: 'PT14M57S' }, // siehst du dich? (Vimeo)
  '1257943353': { hochgeladen: '2026-12-25', dauer: 'PT1M59S' }, // Vielleicht (Vimeo)
  L_KqwPinNzI: { hochgeladen: '2025-06-15T08:17:36-07:00', dauer: 'PT58S' }, // Orangenpflücken
  'Qm-xUZpwJ7M': { hochgeladen: '2024-10-29T11:44:03-07:00', dauer: 'PT2M36S' }, // Lass ma Pasta kochn
  a0CtVG4E8EE: { hochgeladen: '2024-07-31T04:07:42-07:00', dauer: 'PT3M31S' }, // Wuschewier 2024
  yESSsgfX_DA: { hochgeladen: '2025-01-22T10:53:16-08:00', dauer: 'PT1M12S' }, // Protectora el Cau
  '1257942282': { hochgeladen: '2026-12-25', dauer: 'PT2M39S' }, // Schaufel Werbung (Vimeo)
};

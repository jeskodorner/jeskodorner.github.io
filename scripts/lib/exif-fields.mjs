// Rohdaten von exifr → Angaben wie in meta.json. Ohne Node-Module: genutzt von scripts/lib/web-image.mjs und beim Hochladen
// im Editor /gestalten/.

export function exifFields(data) {
  // Standardtexte, die Kameras selbst in die Bildbeschreibung schreiben – keine echte Bildunterschrift
  const CAMERA_DEFAULTS = /^(OLYMPUS DIGITAL CAMERA|SONY DSC|DIGITAL CAMERA|KODAK.*DIGITAL CAMERA|DCIM|Default|Image|Picture|SAMSUNG|LEICA|NIKON|CANON|PENTAX|Photo)$/i;
  const text = (v) => {
    if (!v) return undefined;
    if (typeof v === 'string') {
      const s = v.trim();
      return s && !CAMERA_DEFAULTS.test(s) ? s : undefined;
    }
    if (Array.isArray(v)) return text(v[0]);
    if (typeof v === 'object' && 'value' in v) return text(v.value);
    return undefined;
  };

  let make = (data.Make ?? '').trim().replace(/\s*(corporation|corp\.?|imaging corp\.?|co\.,? ?ltd\.?)$/i, '');
  if (make.length > 3 && make === make.toUpperCase()) make = make[0] + make.slice(1).toLowerCase();
  const model = (data.Model ?? '').trim();
  const camera = model ? (model.toLowerCase().startsWith(make.toLowerCase()) ? model : `${make} ${model}`.trim()) : make || undefined;

  const t = data.ExposureTime;
  const shutter =
    typeof t === 'number' && t > 0 ? (t >= 1 ? `${Math.round(t * 10) / 10}` : `1/${Math.round(1 / t)}`) : undefined;
  const iso = data.ISO ?? data.ISOSpeedRatings ?? data.PhotographicSensitivity;
  const date = data.DateTimeOriginal ?? data.CreateDate;

  const exif = Object.fromEntries(
    Object.entries({
      camera: camera || undefined,
      lens: (data.LensModel ?? data.Lens ?? '').toString().trim() || undefined,
      aperture: typeof data.FNumber === 'number' ? Math.round(data.FNumber * 10) / 10 : undefined,
      shutter,
      iso: Array.isArray(iso) ? iso[0] : iso,
      focalLength: typeof data.FocalLength === 'number' ? Math.round(data.FocalLength) : undefined,
      date: date instanceof Date && !Number.isNaN(date.getTime()) ? localIso(date) : undefined,
    }).filter(([, v]) => v !== undefined && v !== ''),
  );

  const gps =
    typeof data.latitude === 'number' && typeof data.longitude === 'number'
      ? { lat: data.latitude, lng: data.longitude }
      : undefined;

  return {
    exif,
    gps,
    /** EXIF „Software“ – „jeskodorner-web“ = schon mit „Fotos aufbereiten“ fertig gemacht (Wasserzeichen drin) */
    software: typeof data.Software === 'string' ? data.Software.trim() : undefined,
    alt: text(data.AltTextAccessibility),
    caption: text(data.Caption) ?? text(data.description) ?? text(data.ImageDescription),
  };
}

/** Aufnahmezeit als lokale Zeit ohne Zeitzone (EXIF kennt meist keine Zeitzone) */
function localIso(d) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

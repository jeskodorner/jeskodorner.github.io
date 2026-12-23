/**
 * Fertigen JPEGs aus dem Browser (ohne jede Metadaten) die Angaben mitgeben, die auch die übrigen Web-Fotos tragen:
 * Urheber und die Markierung „schon aufbereitet“. Sonst nichts – insbesondere nie einen Ort.
 */
export function withCopyright(jpeg: Uint8Array, copyright: string, software = 'jeskodorner-web'): Uint8Array {
  if (jpeg[0] !== 0xff || jpeg[1] !== 0xd8) return jpeg;
  const text = new TextEncoder();
  // IFD0: Software (0x0131), Artist (0x013b), Copyright (0x8298) – als Text, Nummern aufsteigend
  const tags: [number, Uint8Array][] = [
    [0x0131, text.encode(`${software}\0`)],
    [0x013b, text.encode(`${copyright.replace(/^©\s*/, '')}\0`)],
    [0x8298, text.encode(`${copyright}\0`)],
  ];
  const start = 8 + 2 + tags.length * 12 + 4;
  const tiff = new Uint8Array(start + tags.reduce((n, [, v]) => n + v.length, 0));
  const view = new DataView(tiff.buffer);
  tiff.set([0x4d, 0x4d, 0, 42, 0, 0, 0, 8]);
  view.setUint16(8, tags.length);
  let at = start;
  tags.forEach(([tag, value], i) => {
    const e = 10 + i * 12;
    view.setUint16(e, tag);
    view.setUint16(e + 2, 2);
    view.setUint32(e + 4, value.length);
    if (value.length <= 4) tiff.set(value, e + 8);
    else {
      view.setUint32(e + 8, at);
      tiff.set(value, at);
      at += value.length;
    }
  });
  const length = 2 + 6 + tiff.length;
  const out = new Uint8Array(jpeg.length + 2 + length);
  out.set([0xff, 0xd8, 0xff, 0xe1, length >> 8, length & 0xff, 0x45, 0x78, 0x69, 0x66, 0, 0]);
  out.set(tiff, 12);
  out.set(jpeg.subarray(2), 12 + tiff.length);
  return out;
}

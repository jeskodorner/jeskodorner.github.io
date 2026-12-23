export function exifFields(data: Record<string, unknown>): {
  exif: Record<string, string | number>;
  gps?: { lat: number; lng: number };
  software?: string;
  alt?: string;
  caption?: string;
};

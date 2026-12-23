export function slugify(input: string): string;
export const naturalSort: (a: string, b: string) => number;
export function defaultAlt(o: { title?: string; index: number; width?: number; height?: number; location?: string; date?: string | Date }): string;
export const isPlaceholderAlt: (alt: unknown) => boolean;

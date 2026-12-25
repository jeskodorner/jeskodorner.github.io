/**
 * Vorschaukarten fürs Teilen, beim Bauen als Bilddateien unter /og/… erzeugt (Aussehen: src/lib/og.ts).
 * Welche Karte welches Foto zeigt: src/lib/og-cards.ts.
 */
import type { APIRoute, GetStaticPaths } from 'astro';
import { renderCard, type Card } from '../../lib/og';
import { getCards } from '../../lib/og-cards';

export const getStaticPaths = (async () =>
  [...(await getCards()).values()].map((card) => ({ params: { card: card.key }, props: { card } }))) satisfies GetStaticPaths;

export const GET: APIRoute = async ({ props }) => {
  const jpg = await renderCard((props as { card: Card }).card);
  return new Response(new Uint8Array(jpg), { headers: { 'Content-Type': 'image/jpeg' } });
};

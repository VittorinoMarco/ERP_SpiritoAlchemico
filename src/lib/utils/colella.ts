import type PocketBase from 'pocketbase';
import { eseguiScaricoMagazzino } from '$lib/utils/inventoryCarico';
import { roundMoney } from '$lib/utils/orders';
import { ymdLocal } from '$lib/utils/format';

/** Deposito di Colella: la giacenza nostra resta nel magazzino. Qui non ci sono clienti né provvigioni. */

export type ColellaTipo = 'spedizione' | 'vendita' | 'rettifica';

export interface ColellaGiacenza {
  id: string;
  prodotto: string;
  quantita: number;
  prezzo: number;
}

function qtyOf(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

async function rowFor(pb: PocketBase, prodottoId: string): Promise<ColellaGiacenza | null> {
  try {
    const row = await pb.collection('colella_giacenze').getFirstListItem(`prodotto = "${prodottoId}"`);
    return {
      id: row.id,
      prodotto: String(row.prodotto),
      quantita: qtyOf(row.quantita),
      prezzo: qtyOf(row.prezzo)
    };
  } catch (err) {
    const status = (err as { status?: number })?.status;
    if (status === 404) return null;
    throw err;
  }
}

async function setQty(pb: PocketBase, prodottoId: string, quantita: number, prezzo?: number): Promise<ColellaGiacenza> {
  const current = await rowFor(pb, prodottoId);
  if (current) {
    const data: Record<string, unknown> = { quantita };
    if (prezzo != null) data.prezzo = prezzo;
    const row = await pb.collection('colella_giacenze').update(current.id, data);
    return { id: row.id, prodotto: prodottoId, quantita: qtyOf(row.quantita), prezzo: qtyOf(row.prezzo) };
  }
  const row = await pb.collection('colella_giacenze').create({
    prodotto: prodottoId,
    quantita,
    prezzo: prezzo ?? 0
  });
  return { id: row.id, prodotto: prodottoId, quantita: qtyOf(row.quantita), prezzo: qtyOf(row.prezzo) };
}

export async function ourStock(pb: PocketBase, prodottoId: string): Promise<number> {
  const list = await pb.collection('inventory').getFullList({ filter: `prodotto = "${prodottoId}"` });
  return qtyOf((list[0] as { giacenza?: number } | undefined)?.giacenza);
}

/** Scala il nostro magazzino e carica la stessa quantità da Colella. */
export async function shipToColella(
  pb: PocketBase,
  opts: { prodottoId: string; quantita: number; note?: string; utenteId?: string }
): Promise<{ quantita: number }> {
  const qty = Math.floor(opts.quantita);
  if (!opts.prodottoId || qty <= 0) throw new Error('Servono prodotto e quantità.');
  const have = await ourStock(pb, opts.prodottoId);
  if (have < qty) throw new Error(`In magazzino ci sono ${have} pezzi: non bastano per spedirne ${qty}.`);

  const current = await rowFor(pb, opts.prodottoId);
  const next = (current?.quantita ?? 0) + qty;
  await setQty(pb, opts.prodottoId, next);
  try {
    await eseguiScaricoMagazzino(pb, {
      prodottoId: opts.prodottoId,
      quantita: qty,
      causale: `Spedizione a Colella${opts.note ? ` · ${opts.note}` : ''}`,
      utenteId: opts.utenteId
    });
    await pb.collection('colella_movimenti').create({
      prodotto: opts.prodottoId,
      tipo: 'spedizione',
      quantita: qty,
      data: ymdLocal(new Date()),
      note: opts.note?.trim() || undefined,
      con_fattura: false
    });
  } catch (err) {
    await setQty(pb, opts.prodottoId, current?.quantita ?? 0);
    throw err;
  }
  return { quantita: next };
}

/** Scarica solo la giacenza di Colella. Nessuna provvigione: i soldi arrivano diretti. */
export async function recordColellaSale(
  pb: PocketBase,
  opts: { prodottoId: string; quantita: number; prezzo: number; data?: string; note?: string; conFattura?: boolean }
): Promise<{ importo: number; quantita: number }> {
  const qty = Math.floor(opts.quantita);
  const prezzo = roundMoney(opts.prezzo);
  if (!opts.prodottoId || qty <= 0) throw new Error('Servono prodotto e quantità.');
  if (!Number.isFinite(prezzo) || prezzo < 0) throw new Error('Prezzo non valido.');
  const current = await rowFor(pb, opts.prodottoId);
  const have = current?.quantita ?? 0;
  if (have < qty) throw new Error(`Colella ha ${have} pezzi: non può venderne ${qty}.`);
  const left = have - qty;
  await setQty(pb, opts.prodottoId, left, current?.prezzo);
  const importo = roundMoney(qty * prezzo);
  try {
    await pb.collection('colella_movimenti').create({
      prodotto: opts.prodottoId,
      tipo: 'vendita',
      quantita: qty,
      prezzo,
      importo,
      data: opts.data || ymdLocal(new Date()),
      note: opts.note?.trim() || undefined,
      con_fattura: opts.conFattura === true
    });
  } catch (err) {
    await setQty(pb, opts.prodottoId, have);
    throw err;
  }
  return { importo, quantita: left };
}

export async function setColellaPrice(pb: PocketBase, prodottoId: string, prezzo: number): Promise<void> {
  const value = roundMoney(prezzo);
  if (!prodottoId || !Number.isFinite(value) || value < 0) throw new Error('Prezzo non valido.');
  const current = await rowFor(pb, prodottoId);
  await setQty(pb, prodottoId, current?.quantita ?? 0, value);
}

import type PocketBase from 'pocketbase';
import { eseguiScaricoMagazzino } from '$lib/utils/inventoryCarico';
import { roundMoney } from '$lib/utils/orders';
import { ymdLocal } from '$lib/utils/format';

/** Giacenza di un agente senza accesso. Non è un utente e non matura provvigione. */

async function rowFor(pb: PocketBase, agenteId: string, prodottoId: string) {
  try {
    const row = await pb.collection('deposito_giacenze').getFirstListItem(
      `agente = "${agenteId}" && prodotto = "${prodottoId}"`
    );
    return { id: row.id, quantita: Number(row.quantita) || 0, prezzo: Number(row.prezzo) || 0 };
  } catch (err) {
    if ((err as { status?: number })?.status === 404) return null;
    throw err;
  }
}

async function setQty(pb: PocketBase, agenteId: string, prodottoId: string, quantita: number, prezzo?: number) {
  const current = await rowFor(pb, agenteId, prodottoId);
  if (current) {
    const data: Record<string, unknown> = { quantita };
    if (prezzo != null) data.prezzo = prezzo;
    await pb.collection('deposito_giacenze').update(current.id, data);
    return;
  }
  await pb.collection('deposito_giacenze').create({
    agente: agenteId,
    prodotto: prodottoId,
    quantita,
    prezzo: prezzo ?? 0
  });
}

export async function shipToAgente(
  pb: PocketBase,
  opts: { agenteId: string; prodottoId: string; quantita: number; note?: string; utenteId?: string }
) {
  const qty = Math.floor(opts.quantita);
  if (!opts.agenteId || !opts.prodottoId || qty <= 0) throw new Error('Servono agente, prodotto e quantità.');
  const inv = await pb.collection('inventory').getFullList({ filter: `prodotto = "${opts.prodottoId}"` });
  const have = Number((inv[0] as { giacenza?: number } | undefined)?.giacenza ?? 0);
  if (have < qty) throw new Error(`In magazzino ci sono ${have} pezzi: non bastano per spedirne ${qty}.`);
  const current = await rowFor(pb, opts.agenteId, opts.prodottoId);
  await setQty(pb, opts.agenteId, opts.prodottoId, (current?.quantita ?? 0) + qty);
  try {
    await eseguiScaricoMagazzino(pb, {
      prodottoId: opts.prodottoId,
      quantita: qty,
      causale: `Spedizione a agente esterno${opts.note ? ` · ${opts.note}` : ''}`,
      utenteId: opts.utenteId
    });
    await pb.collection('deposito_movimenti').create({
      agente: opts.agenteId,
      prodotto: opts.prodottoId,
      tipo: 'spedizione',
      quantita: qty,
      data: ymdLocal(new Date()),
      note: opts.note?.trim() || undefined,
      con_fattura: false
    });
  } catch (err) {
    await setQty(pb, opts.agenteId, opts.prodottoId, current?.quantita ?? 0);
    throw err;
  }
}

export async function recordVenditaAgente(
  pb: PocketBase,
  opts: {
    agenteId: string;
    prodottoId: string;
    quantita: number;
    prezzo: number;
    data?: string;
    note?: string;
    conFattura?: boolean;
  }
) {
  const qty = Math.floor(opts.quantita);
  const prezzo = roundMoney(opts.prezzo);
  if (!opts.agenteId || !opts.prodottoId || qty <= 0) throw new Error('Servono agente, prodotto e quantità.');
  if (!Number.isFinite(prezzo) || prezzo < 0) throw new Error('Prezzo non valido.');
  const current = await rowFor(pb, opts.agenteId, opts.prodottoId);
  const have = current?.quantita ?? 0;
  if (have < qty) throw new Error(`Questo agente ha ${have} pezzi: non può venderne ${qty}.`);
  await setQty(pb, opts.agenteId, opts.prodottoId, have - qty, current?.prezzo);
  try {
    await pb.collection('deposito_movimenti').create({
      agente: opts.agenteId,
      prodotto: opts.prodottoId,
      tipo: 'vendita',
      quantita: qty,
      prezzo,
      importo: roundMoney(qty * prezzo),
      data: opts.data || ymdLocal(new Date()),
      note: opts.note?.trim() || undefined,
      con_fattura: opts.conFattura === true
    });
  } catch (err) {
    await setQty(pb, opts.agenteId, opts.prodottoId, have);
    throw err;
  }
}

export async function setPrezzoAgente(pb: PocketBase, agenteId: string, prodottoId: string, prezzo: number) {
  const value = roundMoney(prezzo);
  if (!Number.isFinite(value) || value < 0) throw new Error('Prezzo non valido.');
  const current = await rowFor(pb, agenteId, prodottoId);
  await setQty(pb, agenteId, prodottoId, current?.quantita ?? 0, value);
}

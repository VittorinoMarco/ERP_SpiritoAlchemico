/**
 * Porta nel gestionale i nuovi ordini del sito (Supabase) senza toccare il sito.
 *
 * Ogni ordine pagato (o in contrassegno) diventa un ordine ecommerce confermato:
 * cliente trovato per email o creato, magazzino e lotti scaricati.
 * Il numero dell'ordine resta quello del sito (SA-…), così non si importa due volte.
 * Si importano solo gli ordini creati dopo SITO_DAL: quelli vecchi non toccano le scorte.
 *
 * Al contrario, il negozio prende dal gestionale la disponibilità: solo sì o no.
 * Su Supabase finisce un segnaposto (99 oppure 0), mai la quantità vera.
 */
import { readFileSync } from 'node:fs';
import { trova } from './flussi.js';

const PAGATI = new Set(['paid', 'processing', 'shipped', 'delivered']);
const ANNULLATI = new Set(['cancelled', 'refunded']);
const IVA = 22;
// Il negozio capisce solo un numero: questo vuol dire «disponibile» e basta.
const DISPONIBILE = 99;
const money = (n) => Math.round(Number(n) * 100) / 100;
const euro = (cent) => money(Number(cent || 0) / 100);
const netto = (lordo) => money(lordo / (1 + IVA / 100));
const testo = (v) => String(v ?? '').trim();
const q = (v) => testo(v).replace(/["\\]/g, '');

/** Legge dal file del sito solo le due variabili che servono. */
export function chiaviSito(file) {
  const out = {};
  for (const riga of readFileSync(file, 'utf8').split('\n')) {
    const m = riga.match(/^\s*(NEXT_PUBLIC_SUPABASE_URL|SUPABASE_SERVICE_ROLE_KEY)\s*=\s*(.*?)\s*$/);
    if (m) out[m[1]] = m[2].replace(/^(["'])(.*)\1$/, '$2');
  }
  if (!out.NEXT_PUBLIC_SUPABASE_URL || !out.SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error('Nel file del sito mancano le chiavi Supabase');
  }
  return { url: out.NEXT_PUBLIC_SUPABASE_URL.replace(/\/$/, ''), key: out.SUPABASE_SERVICE_ROLE_KEY };
}

async function leggiOrdini({ url, key }, dal) {
  const tutti = [];
  for (let offset = 0; ; offset += 500) {
    const res = await fetch(
      `${url}/rest/v1/orders?select=*,order_items(*)&created_at=gte.${encodeURIComponent(dal)}&order=created_at.asc&limit=500&offset=${offset}`,
      { headers: { apikey: key, authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(20_000) }
    );
    if (!res.ok) throw new Error(`Supabase ha risposto ${res.status}`);
    const pagina = await res.json();
    tutti.push(...pagina);
    if (pagina.length < 500) return tutti;
  }
}

export function createShopSync({ pb, withPb, flows, ymdRome, chiavi, dal, log = console }) {
  const tutti = (c, o) => withPb(() => pb.collection(c).getFullList(o));
  const crea = (c, d) => withPb(() => pb.collection(c).create(d));
  const aggiorna = (c, id, d) => withPb(() => pb.collection(c).update(id, d));
  const elimina = (c, id) => withPb(() => pb.collection(c).delete(id));
  const giaSegnalati = new Set();

  function segnala(numero, messaggio) {
    const chiave = `${numero}:${messaggio}`;
    if (giaSegnalati.has(chiave)) return;
    giaSegnalati.add(chiave);
    log.error(`sito ${numero}: ${messaggio}`);
  }

  /** Aggiunge una nota una volta sola, così resta visibile a chi apre l'ordine. */
  async function annota(ordine, nota) {
    if (testo(ordine.note).includes(nota)) return;
    ordine.note = [testo(ordine.note), nota].filter(Boolean).join(' · ');
    await aggiorna('orders', ordine.id, { note: ordine.note });
  }

  async function cliente(web) {
    const email = testo(web.email).toLowerCase();
    if (email) {
      const [trovato] = await tutti('clients', { filter: `email ~ "${q(email)}"` }).then((l) =>
        l.filter((c) => testo(c.email).toLowerCase() === email)
      );
      if (trovato) return trovato;
    }
    const a = web.shipping_address || {};
    return crea('clients', {
      ragione_sociale: testo(a.full_name) || email,
      tipo: 'ecommerce',
      email: email || undefined,
      telefono: testo(a.phone) || undefined,
      indirizzo: [a.line1, a.line2].map(testo).filter(Boolean).join(', ') || undefined,
      citta: testo(a.city) || undefined,
      provincia: testo(a.province) || undefined,
      cap: testo(a.postal_code) || undefined,
      note: 'Cliente arrivato dal sito'
    });
  }

  async function righe(web) {
    const prodotti = await tutti('products');
    return (web.order_items || []).map((item) => {
      const snap = item.product_snapshot || {};
      const cercato = testo(snap.slug).replace(/-/g, ' ') || testo(snap.name);
      const esito = trova(prodotti, cercato, (p) => [p.nome]);
      if (!esito.uno) throw new Error(`bottiglia «${cercato}» non riconosciuta nel catalogo del gestionale`);
      const quantita = Number(item.quantity);
      const pieno = euro(item.unit_price_cents) * quantita;
      const pagato = euro(item.line_total_cents);
      return {
        prodotto: esito.uno.id,
        quantita,
        prezzo_unitario: netto(euro(item.unit_price_cents)),
        sconto_percentuale: pieno > 0 ? money(Math.max(0, (1 - pagato / pieno) * 100)) : 0,
        totale_riga: netto(pagato)
      };
    });
  }

  function note(web) {
    const parti = ['Ordine dal sito', web.payment_method === 'contrassegno' ? 'contrassegno' : 'pagato con carta'];
    if (web.shipping_cents) parti.push(`spedizione ${euro(web.shipping_cents).toFixed(2)} €`);
    if (web.cod_fee_cents) parti.push(`supplemento contrassegno ${euro(web.cod_fee_cents).toFixed(2)} €`);
    if (web.discount_code) parti.push(`codice ${web.discount_code}`);
    if (testo(web.notes)) parti.push(`note del cliente: ${testo(web.notes)}`);
    if (web.gift_note) parti.push('con biglietto regalo (testo sul sito)');
    return parti.join(' · ');
  }

  async function importa(web) {
    const numero = testo(web.order_number);
    let [ordine] = await tutti('orders', { filter: `numero_ordine = "${q(numero)}"` });

    if (!ordine) {
      if (!PAGATI.has(web.status)) return null;
      // Un ordine importato e poi eliminato a mano non deve ricomparire.
      const storico = await tutti('activity_log', { filter: `azione = "importato_dal_sito" && record_rif = "${q(numero)}"` });
      if (storico.length) return null;
      const linee = await righe(web);
      if (!linee.length) throw new Error('ordine senza righe');
      const c = await cliente(web);
      const totale = euro(web.total_cents);
      ordine = await crea('orders', {
        numero_ordine: numero,
        cliente: c.id,
        data_ordine: ymdRome(new Date(web.created_at)),
        stato: 'bozza',
        canale: 'ecommerce',
        totale,
        totale_imponibile: netto(totale),
        iva: money(totale - netto(totale)),
        iva_percentuale: IVA,
        con_fattura: true,
        stato_pagamento: web.payment_method === 'contrassegno' ? 'da_incassare' : 'pagato',
        note: note(web)
      });
    }

    if (ordine.stato === 'bozza' && PAGATI.has(web.status)) {
      // Anche dopo un'interruzione: le righe si riscrivono e l'ordine si conferma.
      const linee = await righe(web);
      const presenti = await tutti('order_items', { filter: `ordine = "${ordine.id}"` });
      if (presenti.length !== linee.length) {
        for (const r of presenti) await elimina('order_items', r.id);
        for (const linea of linee) await crea('order_items', { ordine: ordine.id, ...linea });
      }
      await flows.cambiaStato({ ordine: ordine.id, stato: 'confermato', forza_giacenza: true });
      ordine.stato = 'confermato';
      const giacenze = await tutti('inventory');
      if (linee.some((l) => giacenze.some((g) => g.prodotto === l.prodotto && Number(g.giacenza) < 0))) {
        await annota(ordine, 'Attenzione: la giacenza è andata sotto zero, controlla il magazzino');
      }
      await crea('activity_log', {
        azione: 'importato_dal_sito',
        collection_rif: 'orders',
        record_rif: numero,
        dettagli: JSON.stringify({ messaggio: `Ordine ${numero} arrivato dal sito` })
      }).catch(() => {});
      log.log(`sito ${numero}: importato`);
    }
    return ordine;
  }

  async function allinea(web, ordine) {
    if (ordine.stato === 'annullato') return;
    if (ANNULLATI.has(web.status)) {
      const partito = ordine.stato === 'spedito' || ordine.stato === 'consegnato';
      if (partito) {
        await annota(ordine, `${web.status === 'refunded' ? 'Rimborsato' : 'Annullato'} sul sito: controlla se la merce rientra`);
        return;
      }
      await flows.cambiaStato({ ordine: ordine.id, stato: 'annullato' });
      log.log(`sito ${web.order_number}: annullato, merce rimessa in magazzino`);
      return;
    }
    const meta = web.status === 'shipped' ? 'spedito' : web.status === 'delivered' ? 'consegnato' : '';
    if (meta && (ordine.stato === 'confermato' || (ordine.stato === 'spedito' && meta === 'consegnato'))) {
      await flows.cambiaStato({ ordine: ordine.id, stato: meta });
    }
  }

  /** Allinea il «disponibile / non disponibile» del negozio al magazzino. */
  async function disponibilita() {
    const [prodotti, giacenze] = await Promise.all([tutti('products'), tutti('inventory')]);
    // Un magazzino letto vuoto è un errore di lettura, non quattro bottiglie esaurite.
    if (!giacenze.length) return;
    const testata = { apikey: chiavi.key, authorization: `Bearer ${chiavi.key}` };
    const res = await fetch(`${chiavi.url}/rest/v1/products?select=slug,stock`, {
      headers: testata,
      signal: AbortSignal.timeout(20_000)
    });
    if (!res.ok) throw new Error(`Supabase ha risposto ${res.status} sulle bottiglie`);
    for (const web of await res.json()) {
      const esito = trova(prodotti, testo(web.slug).replace(/-/g, ' '), (p) => [p.nome]);
      if (!esito.uno) {
        segnala(web.slug, 'bottiglia del negozio senza corrispondenza nel gestionale: disponibilità non toccata');
        continue;
      }
      const pezzi = giacenze
        .filter((g) => g.prodotto === esito.uno.id)
        .reduce((somma, g) => somma + Number(g.giacenza || 0), 0);
      const stock = esito.uno.attivo !== false && pezzi > 0 ? DISPONIBILE : 0;
      if (Number(web.stock) === stock) continue;
      const scritto = await fetch(`${chiavi.url}/rest/v1/products?slug=eq.${encodeURIComponent(web.slug)}`, {
        method: 'PATCH',
        headers: { ...testata, 'content-type': 'application/json', prefer: 'return=minimal' },
        body: JSON.stringify({ stock }),
        signal: AbortSignal.timeout(20_000)
      });
      if (!scritto.ok) throw new Error(`Supabase ha risposto ${scritto.status} salvando ${web.slug}`);
      log.log(`sito ${web.slug}: ${stock ? 'disponibile' : 'non disponibile'}`);
    }
  }

  let inCorso = false;
  return async function giro() {
    if (inCorso) return;
    inCorso = true;
    try {
      for (const web of await leggiOrdini(chiavi, dal)) {
        try {
          const ordine = await importa(web);
          if (ordine) await allinea(web, ordine);
        } catch (err) {
          segnala(web.order_number, err?.message || String(err));
        }
      }
    } catch (err) {
      log.error('sito: sincronizzazione ordini non riuscita:', err?.message || err);
    }
    // Dopo gli ordini, così conta anche la merce appena scaricata.
    try {
      await disponibilita();
    } catch (err) {
      log.error('sito: disponibilità non aggiornata:', err?.message || err);
    } finally {
      inCorso = false;
    }
  };
}

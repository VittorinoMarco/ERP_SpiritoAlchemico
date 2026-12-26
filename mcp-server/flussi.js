/**
 * Flussi completi per il connettore: ordini, clienti, prodotti e magazzino.
 *
 * Fanno in un colpo quello che fa il gestionale web, così chi lavora via MCP non deve
 * ricomporre i passaggi (e non può saltarne uno, per esempio lo scarico del magazzino).
 *
 * Regola: prima si risolve tutto (cliente, venditore, bottiglie), poi si scrive.
 * Se qualcosa è ambiguo non si scrive niente e si restituiscono i candidati.
 */
import { randomBytes } from 'node:crypto';

const STATI = ['bozza', 'confermato', 'spedito', 'consegnato'];
const CATEGORIE = ['amaro', 'limoncello', 'gin', 'bitter', 'vermouth'];
const TIPI_CLIENTE = ['horeca', 'ecommerce', 'distributore'];
const RIEMPITIVI = new Set(['srl', 'srls', 'snc', 'sas', 'spa', 'di', 'il', 'la', 'lo', 'ditta']);
const LISTINI = {
  horeca: 'horeca',
  bar: 'horeca',
  locali: 'horeca',
  ecommerce: 'ecommerce',
  online: 'ecommerce',
  diretto: 'diretto',
  listino: 'diretto'
};

export class Chiarimento extends Error {
  constructor(message, candidati) {
    super(message);
    this.candidati = candidati;
  }
}

const money = (n) => Math.round(Number(n) * 100) / 100;
const testo = (v) => String(v ?? '').trim();
const norm = (v) =>
  testo(v)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
const parole = (v) => norm(v).split(' ').filter((w) => w && !RIEMPITIVI.has(w));
const chiave = (v) => parole(v).join('');
const cifre = (v) => testo(v).replace(/\D/g, '').slice(-9);
const compatto = (v) => testo(v).toUpperCase().replace(/[^A-Z0-9]/g, '');
const nomeUtente = (u) => [u.nome, u.cognome].filter(Boolean).join(' ') || u.email;

/**
 * Trova un solo elemento: per id, poi per nome identico, poi per parole intere.
 * Restituisce { uno } oppure { molti } (lista vuota se non c'è nulla).
 */
export function trova(items, query, campi) {
  const q = testo(query);
  if (!q) return { molti: [] };
  const perId = items.find((x) => x.id === q);
  if (perId) return { uno: perId };
  const k = chiave(q);
  const identici = items.filter((x) => campi(x).some((c) => k && chiave(c) === k));
  if (identici.length === 1) return { uno: identici[0] };
  if (identici.length > 1) return { molti: identici };
  const richieste = parole(q);
  const parziali = items.filter((x) => {
    const presenti = new Set(campi(x).flatMap(parole));
    return richieste.length > 0 && richieste.every((w) => presenti.has(w));
  });
  if (parziali.length === 1) return { uno: parziali[0] };
  return { molti: parziali };
}

export function createFlows({ pb, withPb, consumeLots, nextLotNumber, formatLotto, ymdRome, publicUrl }) {
  const tutti = (collection, options) => withPb(() => pb.collection(collection).getFullList(options));
  const uno = (collection, id, options) => withPb(() => pb.collection(collection).getOne(id, options));
  const crea = (collection, data) => withPb(() => pb.collection(collection).create(data));
  const aggiorna = (collection, id, data) => withPb(() => pb.collection(collection).update(id, data));
  const elimina = (collection, id) => withPb(() => pb.collection(collection).delete(id));

  const vistaCliente = (c) => ({ id: c.id, nome: c.ragione_sociale, tipo: c.tipo, citta: c.citta || undefined, telefono: c.telefono || undefined });
  const vistaProdotto = (p) => ({
    id: p.id,
    nome: p.nome,
    sku: p.sku,
    prezzo_bar: p.prezzo_horeca,
    prezzo_online: p.prezzo_ecommerce,
    prezzo_listino: p.prezzo_listino
  });

  async function registro(collection, recordId, azione, messaggio) {
    try {
      await crea('activity_log', {
        azione,
        collection_rif: collection,
        record_rif: recordId,
        dettagli: JSON.stringify({ messaggio: `${messaggio} (da connettore MCP)` })
      });
    } catch {
      // Il registro non deve bloccare l'operazione.
    }
  }

  /* ---------- Persone ---------- */

  const agentiConAccesso = () => tutti('users', { filter: 'ruolo = "agente"' });
  const agentiSenzaAccesso = async () => (await tutti('agenti_esterni', { sort: 'nome' })).filter((a) => a.attivo !== false);

  async function risolviAgente(chi) {
    const lista = await agentiConAccesso();
    const esito = trova(lista, chi, (u) => [nomeUtente(u), u.email, u.nome]);
    if (esito.uno) return esito.uno;
    const esterni = trova(await agentiSenzaAccesso(), chi, (a) => [a.nome]);
    const nota = esterni.uno
      ? ` «${esterni.uno.nome}» è un agente senza accesso: usa venditore { "tipo": "agente_esterno" }.`
      : '';
    throw new Chiarimento(
      (esito.molti.length ? `Più agenti corrispondono a «${chi}».` : `Nessun agente con accesso si chiama «${chi}».`) + nota,
      (esito.molti.length ? esito.molti : lista).map((u) => ({ id: u.id, nome: nomeUtente(u), email: u.email }))
    );
  }

  async function risolviEsterno(chi) {
    const lista = await agentiSenzaAccesso();
    const esito = trova(lista, chi, (a) => [a.nome]);
    if (esito.uno) return esito.uno;
    throw new Chiarimento(
      esito.molti.length
        ? `Più schede senza accesso corrispondono a «${chi}».`
        : `Nessun agente esterno o importatore si chiama «${chi}». Se è nuovo, crealo con crea_agente_esterno o crea_agente_estero.`,
      (esito.molti.length ? esito.molti : lista).map((a) => ({ id: a.id, nome: a.nome, tipo: a.tipo, paese: a.paese || undefined }))
    );
  }

  /* ---------- Clienti ---------- */

  function simili(clienti, nuovo) {
    return clienti.filter(
      (c) =>
        (chiave(nuovo.nome) && chiave(c.ragione_sociale) === chiave(nuovo.nome)) ||
        (compatto(nuovo.partita_iva).length > 6 && compatto(c.partita_iva) === compatto(nuovo.partita_iva)) ||
        (cifre(nuovo.telefono).length > 6 && cifre(c.telefono) === cifre(nuovo.telefono)) ||
        (testo(nuovo.email) && testo(c.email).toLowerCase() === testo(nuovo.email).toLowerCase())
    );
  }

  function datiCliente(input) {
    const nome = testo(input?.nome || input?.ragione_sociale);
    if (!nome) throw new Error('Serve il nome del cliente.');
    const tipo = testo(input.tipo) || 'horeca';
    if (!TIPI_CLIENTE.includes(tipo)) throw new Error('tipo cliente: horeca, ecommerce o distributore.');
    const data = { ragione_sociale: nome, tipo };
    for (const k of ['partita_iva', 'codice_fiscale', 'codice_sdi', 'pec', 'referente', 'indirizzo', 'citta', 'provincia', 'cap', 'telefono', 'email', 'note']) {
      if (testo(input[k])) data[k] = testo(input[k]);
    }
    return data;
  }

  async function controllaDoppione(input) {
    const trovati = simili(await tutti('clients'), { ...input, nome: input.nome || input.ragione_sociale });
    if (trovati.length && input.crea_comunque !== true) {
      throw new Chiarimento(
        'Il cliente sembra esistere già. Usa il suo id, oppure ripeti con crea_comunque: true se è davvero un altro.',
        trovati.map(vistaCliente)
      );
    }
  }

  async function creaCliente(input) {
    const data = datiCliente(input);
    await controllaDoppione(input);
    if (testo(input.agente)) data.agente = (await risolviAgente(input.agente)).id;
    const row = await crea('clients', data);
    await registro('clients', row.id, 'creato', `Cliente ${row.ragione_sociale}`);
    return { creato: true, cliente: vistaCliente(row), agente: data.agente || null, link: `${publicUrl}/clienti/${row.id}` };
  }

  async function risolviCliente(chi) {
    const esito = trova(await tutti('clients'), chi, (c) => [c.ragione_sociale]);
    if (esito.uno) return esito.uno;
    throw new Chiarimento(
      esito.molti.length
        ? `Più clienti corrispondono a «${chi}»: chiedi quale.`
        : `Nessun cliente si chiama «${chi}». Se è nuovo, passa nuovo_cliente.`,
      esito.molti.map(vistaCliente)
    );
  }

  async function assegnaAgente(input) {
    const cliente = await risolviCliente(input.cliente);
    const chi = testo(input.agente);
    const nessuno = !chi || ['nessuno', 'diretto', 'nessun agente'].includes(norm(chi));
    const agente = nessuno ? null : await risolviAgente(chi);
    await aggiorna('clients', cliente.id, { agente: agente ? agente.id : '' });
    await registro('clients', cliente.id, 'modificato', agente ? `Assegnato a ${nomeUtente(agente)}` : 'Agente rimosso');
    return { cliente: cliente.ragione_sociale, agente: agente ? nomeUtente(agente) : null };
  }

  /* ---------- Magazzino ---------- */

  async function risolviProdotto(chi, prodotti) {
    const q = testo(chi);
    const perSku = prodotti.filter((p) => compatto(p.sku) === compatto(q));
    if (perSku.length === 1) return perSku[0];
    const esito = trova(prodotti, q, (p) => [p.nome]);
    if (esito.uno) return esito.uno;
    throw new Chiarimento(
      esito.molti.length ? `Più bottiglie corrispondono a «${q}».` : `Nessuna bottiglia si chiama «${q}».`,
      (esito.molti.length ? esito.molti : prodotti).map(vistaProdotto)
    );
  }

  const rigaGiacenza = async (prodotto) => (await tutti('inventory', { filter: `prodotto = "${prodotto}"` }))[0];

  async function sommaGiacenza(prodotto, delta) {
    const riga = await rigaGiacenza(prodotto);
    if (riga) {
      const campo = delta >= 0 ? 'giacenza+' : 'giacenza-';
      const agg = await aggiorna('inventory', riga.id, { [campo]: Math.abs(delta) });
      return Number(agg.giacenza);
    }
    await crea('inventory', { prodotto, giacenza: delta, giacenza_minima: 0 });
    return delta;
  }

  async function carico(prodotto, quantita, { causale, prezzo, lottoDogana, ordineRif, nuovoLotto = true }) {
    const lotto = nuovoLotto ? formatLotto((await nextLotNumber()) + 1) : '';
    const movimento = { prodotto, tipo: 'carico', quantita, causale };
    if (lotto) movimento.lotto_interno = lotto;
    if (lottoDogana) movimento.lotto_dogana = lottoDogana;
    if (prezzo != null) movimento.prezzo_unitario = prezzo;
    if (ordineRif) movimento.ordine_rif = ordineRif;
    await crea('inventory_movements', movimento);
    const giacenza = await sommaGiacenza(prodotto, quantita);
    if (lotto) {
      await crea('inventory_lots', {
        prodotto,
        lotto_interno: lotto,
        lotto_dogana: lottoDogana || undefined,
        quantita,
        quantita_iniziale: quantita,
        prezzo_unitario: prezzo ?? undefined,
        data: ymdRome()
      }).catch(() => {});
    }
    return { giacenza, lotto: lotto || undefined };
  }

  async function scarico(prodotto, quantita, { causale, ordineRif }) {
    const movimento = { prodotto, tipo: 'scarico', quantita, causale };
    if (ordineRif) movimento.ordine_rif = ordineRif;
    await crea('inventory_movements', movimento);
    const giacenza = await sommaGiacenza(prodotto, -quantita);
    await consumeLots(prodotto, quantita);
    return { giacenza };
  }

  async function movimenta(input) {
    const prodotti = await tutti('products');
    const p = await risolviProdotto(input.prodotto, prodotti);
    const tipo = testo(input.tipo);
    const q = Math.floor(Number(input.quantita));
    const causale = testo(input.causale);
    const prima = Number((await rigaGiacenza(p.id))?.giacenza ?? 0);
    if (!['carico', 'scarico', 'conta'].includes(tipo)) throw new Error('tipo: carico, scarico o conta.');
    if (!Number.isFinite(q) || q < 0 || (tipo !== 'conta' && q === 0)) throw new Error('Quantità non valida.');

    let esito;
    if (tipo === 'carico') {
      const prezzo = input.prezzo_unitario != null ? money(input.prezzo_unitario) : undefined;
      esito = await carico(p.id, q, { causale: causale || 'Carico', prezzo, lottoDogana: testo(input.lotto_dogana) });
    } else if (tipo === 'scarico') {
      if (!causale) throw new Error('Per scaricare serve la causale (rottura, omaggio, campione…).');
      if (q > prima && input.forza_giacenza !== true) {
        throw new Error(`${p.nome}: in magazzino ce ne sono ${prima}, non bastano per scaricarne ${q}.`);
      }
      esito = await scarico(p.id, q, { causale });
    } else {
      const diff = q - prima;
      if (diff === 0) return { prodotto: p.nome, giacenza: prima, nota: 'La conta coincide: nessun movimento.' };
      await crea('inventory_movements', {
        prodotto: p.id,
        tipo: 'rettifica',
        quantita: Math.abs(diff),
        causale: `Rettifica inventario: da ${prima} a ${q}${causale ? ` · ${causale}` : ''}`
      });
      esito = { giacenza: await sommaGiacenza(p.id, diff) };
    }
    await registro('inventory_movements', p.id, 'movimento_magazzino', `${tipo} ${q} × ${p.nome}`);
    return { prodotto: p.nome, tipo, quantita: q, giacenza_prima: prima, giacenza: esito.giacenza, lotto: esito.lotto };
  }

  async function creaProdotto(input) {
    const nome = testo(input.nome);
    const categoria = norm(input.categoria);
    const bar = Number(input.prezzo_bar);
    const online = Number(input.prezzo_online);
    if (!nome) throw new Error('Serve il nome.');
    if (!CATEGORIE.includes(categoria)) throw new Error(`categoria: ${CATEGORIE.join(', ')}.`);
    if (!(bar >= 0) || !(online >= 0)) throw new Error('Servono prezzo_bar e prezzo_online, IVA esclusa. Se mancano, chiedili.');
    const prodotti = await tutti('products');
    const lettere = nome.normalize('NFD').replace(/[^a-zA-Z]/g, '').slice(0, 3).toUpperCase();
    const formato = String(Math.round((Number(input.formato_ml) || 700) / 10)).padStart(3, '0');
    const sku = testo(input.sku) || `${lettere}-${formato}`;
    const doppi = prodotti.filter((p) => chiave(p.nome) === chiave(nome) || compatto(p.sku) === compatto(sku));
    if (doppi.length && input.crea_comunque !== true) {
      throw new Chiarimento(
        'Una bottiglia con questo nome o codice c’è già. Se è un formato diverso, passa sku e crea_comunque: true.',
        doppi.map(vistaProdotto)
      );
    }
    const row = await crea('products', {
      nome,
      sku,
      categoria,
      prezzo_horeca: money(bar),
      prezzo_ecommerce: money(online),
      prezzo_listino: money(input.prezzo_listino ?? online),
      volume_ml: input.formato_ml ? Number(input.formato_ml) : undefined,
      gradazione: input.gradi ? Number(input.gradi) : undefined,
      descrizione: testo(input.descrizione) || undefined,
      attivo: true
    });
    const iniziali = Math.floor(Number(input.bottiglie_iniziali) || 0);
    if (iniziali > 0) await carico(row.id, iniziali, { causale: 'Giacenza iniziale' });
    await registro('products', row.id, 'creato', `Prodotto ${nome}`);
    return { creato: true, prodotto: vistaProdotto(row), giacenza: iniziali, link: `${publicUrl}/prodotti/${row.id}` };
  }

  /* ---------- Provvigioni (stessa formula del gestionale) ---------- */

  async function maturaProvvigioni(order) {
    if (!order.agente) return [];
    const agente = await uno('users', order.agente);
    const base = money(
      order.totale_imponibile || Number(order.totale || 0) / (1 + Number(order.iva_percentuale ?? 22) / 100)
    );
    let quote = [{ id: agente.id, pct: Number(agente.provvigione_percentuale) || 0 }];
    if (agente.agente_padre && agente.agente_padre !== agente.id) {
      const padre = await uno('users', agente.agente_padre);
      const padrePct = Math.max(0, Number(padre.provvigione_percentuale) || 0);
      const figlioPct = Math.max(0, Math.min(Number(agente.provvigione_percentuale) || 0, padrePct));
      quote = [
        { id: agente.id, pct: money(figlioPct) },
        { id: padre.id, pct: money(padrePct - figlioPct) }
      ];
    }
    const create = [];
    for (const quota of quote) {
      const giaC = await tutti('agent_commissions', { filter: `ordine = "${order.id}" && agente = "${quota.id}"` });
      const importo = money((base * quota.pct) / 100);
      if (giaC.length || importo <= 0) continue;
      await crea('agent_commissions', {
        agente: quota.id,
        ordine: order.id,
        totale_ordine: base,
        percentuale: quota.pct,
        importo,
        stato: 'maturata',
        data_maturata: ymdRome()
      });
      create.push({ agente: quota.id, percentuale: quota.pct, importo });
    }
    return create;
  }

  /* ---------- Ordini ---------- */

  const statoDi = (o) => (o.stato === 'completato' ? 'consegnato' : o.stato);

  async function risolviOrdine(chi) {
    const q = testo(chi);
    if (!q) throw new Error('Serve l’ordine (numero o id).');
    const lista = await tutti('orders', { expand: 'cliente' });
    const esatto = lista.find((o) => o.id === q || compatto(o.numero_ordine) === compatto(q));
    if (esatto) return esatto;
    const perCliente = lista.filter((o) => parole(q).every((w) => parole(o.expand?.cliente?.ragione_sociale).includes(w)));
    throw new Chiarimento(
      `Nessun ordine con numero «${q}».${perCliente.length ? ' Forse è uno di questi: chiedi quale.' : ''}`,
      perCliente.slice(-10).map((o) => ({
        numero: o.numero_ordine,
        cliente: o.expand?.cliente?.ragione_sociale,
        data: o.data_ordine,
        totale: o.totale,
        stato: o.stato
      }))
    );
  }

  async function mancanti(righe) {
    const serve = new Map();
    for (const r of righe) serve.set(r.prodotto, (serve.get(r.prodotto) ?? 0) + Number(r.quantita || 0));
    const out = [];
    for (const [prodotto, quantita] of serve) {
      const disponibili = Number((await rigaGiacenza(prodotto))?.giacenza ?? 0);
      if (quantita > disponibili) {
        const p = await uno('products', prodotto);
        out.push({ bottiglia: p.nome, richieste: quantita, disponibili });
      }
    }
    return out;
  }

  async function ripristinaOrdine(order) {
    const movimenti = await tutti('inventory_movements', { filter: `ordine_rif = "${order.id}"` });
    const netto = new Map();
    for (const m of movimenti) {
      const segno = m.tipo === 'scarico' ? 1 : m.tipo === 'carico' ? -1 : 0;
      netto.set(m.prodotto, (netto.get(m.prodotto) ?? 0) + segno * Number(m.quantita || 0));
    }
    const rientrati = [];
    for (const [prodotto, q] of netto) {
      if (q <= 0) continue;
      await carico(prodotto, q, {
        causale: `Ripristino annullamento ordine ${order.numero_ordine}`,
        ordineRif: order.id,
        nuovoLotto: false
      });
      rientrati.push({ prodotto, quantita: q });
    }
    return rientrati;
  }

  async function cambiaStato(input) {
    const order = await risolviOrdine(input.ordine);
    const meta = norm(input.stato);
    const da = statoDi(order);
    const numero = order.numero_ordine;
    if (![...STATI, 'annullato'].includes(meta)) throw new Error('stato: confermato, spedito, consegnato o annullato.');
    if (meta === da) return { ordine: numero, stato: da, nota: 'Era già in questo stato: non è cambiato nulla.' };
    if (da === 'annullato') throw new Error(`L’ordine ${numero} è annullato e non si riapre: creane uno nuovo.`);

    if (meta === 'annullato') {
      if (da === 'consegnato') throw new Error('Un ordine consegnato non si annulla: il reso va concordato a mano.');
      const documenti = await tutti('invoices', { filter: `ordine = "${order.id}"` });
      if (documenti.length) throw new Error(`L’ordine ${numero} ha un documento collegato (${documenti[0].numero_fattura}): non si annulla da qui.`);
      const rientrati = await ripristinaOrdine(order);
      await aggiorna('orders', order.id, { stato: 'annullato' });
      let stornate = 0;
      for (const c of await tutti('agent_commissions', { filter: `ordine = "${order.id}" && stato = "maturata"` })) {
        await aggiorna('agent_commissions', c.id, {
          stato: 'stornata',
          data_storno: ymdRome(),
          motivo_storno: `Ordine ${numero} annullato`
        });
        stornate++;
      }
      await registro('orders', order.id, 'stato_cambiato', `Da ${da} a annullato`);
      return { ordine: numero, da, stato: 'annullato', bottiglie_rientrate: rientrati.reduce((s, r) => s + r.quantita, 0), provvigioni_stornate: stornate };
    }

    if (STATI.indexOf(meta) < STATI.indexOf(da)) throw new Error(`L’ordine è ${da}: non torna indietro. Si può solo annullare.`);
    const righe = await tutti('order_items', { filter: `ordine = "${order.id}"` });
    let scaricate = 0;

    if (da === 'bozza') {
      if (!righe.length) throw new Error('L’ordine non ha righe: non si conferma.');
      const corte = await mancanti(righe);
      if (corte.length && input.forza_giacenza !== true) {
        throw new Chiarimento(
          'La giacenza non basta: l’ordine resta in bozza. Carica la merce, oppure ripeti con forza_giacenza: true se l’utente accetta di andare sotto zero.',
          corte
        );
      }
      try {
        for (const r of righe) {
          const q = Number(r.quantita) || 0;
          if (q <= 0) continue;
          await scarico(r.prodotto, q, { causale: `Ordine ${numero}`, ordineRif: order.id });
          scaricate += q;
        }
        await aggiorna('orders', order.id, { stato: 'confermato' });
      } catch (err) {
        await ripristinaOrdine(order).catch(() => {});
        throw err;
      }
    }

    for (const passo of ['spedito', 'consegnato']) {
      if (STATI.indexOf(meta) < STATI.indexOf(passo) || STATI.indexOf(da) >= STATI.indexOf(passo)) continue;
      try {
        await aggiorna('orders', order.id, { stato: passo });
      } catch (err) {
        if (passo === 'consegnato' && err?.status === 400) await aggiorna('orders', order.id, { stato: 'completato' });
        else throw err;
      }
    }

    let provvigioni = [];
    if (meta === 'consegnato' && order.con_fattura === false) {
      provvigioni = await maturaProvvigioni(await uno('orders', order.id));
    }
    await registro('orders', order.id, 'stato_cambiato', `Da ${da} a ${meta}`);
    return { ordine: numero, da, stato: meta, bottiglie_scaricate: scaricate || undefined, provvigioni: provvigioni.length ? provvigioni : undefined };
  }

  async function creaOrdine(input) {
    const righeIn = Array.isArray(input.righe) ? input.righe : [];
    if (!righeIn.length) throw new Error('Servono le righe: bottiglia e quantità.');
    if (!testo(input.cliente) === !input.nuovo_cliente) throw new Error('Passa cliente (nome o id) oppure nuovo_cliente, non entrambi.');

    // 1. Si risolve tutto prima di scrivere.
    const prodotti = await tutti('products');
    const risolte = [];
    for (const r of righeIn) {
      const p = await risolviProdotto(r.prodotto, prodotti);
      const quantita = Number(r.quantita);
      if (!Number.isInteger(quantita) || quantita <= 0) throw new Error(`Quantità non valida per ${p.nome}.`);
      risolte.push({ p, quantita, prezzo: r.prezzo, sconto: Math.min(100, Math.max(0, Number(r.sconto) || 0)) });
    }

    let cliente = null;
    let datiNuovo = null;
    if (input.nuovo_cliente) {
      datiNuovo = datiCliente(input.nuovo_cliente);
      await controllaDoppione(input.nuovo_cliente);
    } else {
      cliente = await risolviCliente(input.cliente);
    }

    const v = input.venditore || {};
    let tipoVenditore = testo(v.tipo);
    let agente = null;
    let esterno = null;
    if (tipoVenditore && !['diretto', 'agente', 'agente_esterno'].includes(tipoVenditore)) {
      throw new Error('venditore.tipo: diretto, agente o agente_esterno.');
    }
    if (tipoVenditore === 'agente') {
      if (testo(v.chi)) agente = await risolviAgente(v.chi);
      else if (cliente?.agente) agente = await uno('users', cliente.agente);
      else throw new Error('Serve venditore.chi: quale agente ha venduto.');
    } else if (tipoVenditore === 'agente_esterno') {
      if (!testo(v.chi)) throw new Error('Serve venditore.chi: quale agente esterno o importatore.');
      esterno = await risolviEsterno(v.chi);
    } else if (!tipoVenditore) {
      if (cliente?.agente) {
        agente = await uno('users', cliente.agente);
        tipoVenditore = 'agente';
      } else tipoVenditore = 'diretto';
    }

    const tipoCliente = cliente?.tipo ?? datiNuovo.tipo;
    const scelto = norm(input.listino);
    if (scelto && !LISTINI[scelto]) throw new Error('listino: bar, online o listino.');
    const canale = LISTINI[scelto] ?? (tipoCliente === 'ecommerce' ? 'ecommerce' : tipoCliente === 'distributore' ? 'diretto' : 'horeca');
    const prezzoDi = (p) =>
      canale === 'horeca' ? p.prezzo_horeca || p.prezzo_listino : canale === 'ecommerce' ? p.prezzo_ecommerce || p.prezzo_listino : p.prezzo_listino;

    const righe = risolte.map((r) => {
      const unitario = money(r.prezzo ?? prezzoDi(r.p) ?? 0);
      if (!Number.isFinite(unitario) || unitario < 0) throw new Error(`Prezzo non valido per ${r.p.nome}.`);
      if (unitario === 0 && r.prezzo == null) throw new Error(`${r.p.nome} non ha un prezzo nel listino scelto: indicalo nella riga.`);
      return {
        nome: r.p.nome,
        prodotto: r.p.id,
        quantita: r.quantita,
        prezzo_unitario: unitario,
        sconto_percentuale: r.sconto,
        totale_riga: money(r.quantita * unitario * (1 - r.sconto / 100))
      };
    });

    const ivaPct = input.iva_percentuale != null ? Number(input.iva_percentuale) : 22;
    if (!(ivaPct >= 0 && ivaPct <= 100)) throw new Error('IVA non valida.');
    const imponibile = money(righe.reduce((s, r) => s + r.totale_riga, 0));
    const iva = money((imponibile * ivaPct) / 100);
    const totale = money(imponibile + iva);

    // Un tentativo ripetuto non deve creare un secondo ordine uguale.
    if (cliente && input.ripeti !== true) {
      const recenti = await tutti('orders', { filter: `cliente = "${cliente.id}" && stato != "annullato"`, sort: '-created' });
      const limite = Date.now() - 15 * 60_000;
      const uguale = recenti.find((o) => Date.parse(String(o.created).replace(' ', 'T')) > limite && money(o.totale) === totale);
      if (uguale) {
        throw new Chiarimento(
          `Un ordine uguale per ${cliente.ragione_sociale} è stato creato pochi minuti fa. Se è davvero un secondo ordine ripeti con ripeti: true.`,
          [{ numero: uguale.numero_ordine, totale: uguale.totale, stato: uguale.stato }]
        );
      }
    }

    // 2. Si scrive.
    const avvisi = [];
    if (datiNuovo) {
      if (agente) datiNuovo.agente = agente.id;
      cliente = await crea('clients', datiNuovo);
      avvisi.push(`Creato il cliente ${cliente.ragione_sociale}.`);
    } else if (agente && !cliente.agente && input.assegna_cliente !== false) {
      await aggiorna('clients', cliente.id, { agente: agente.id });
      avvisi.push(`${cliente.ragione_sociale} ora è assegnato a ${nomeUtente(agente)}.`);
    }

    const alfabeto = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    const oggi = ymdRome();
    const numero = `ORD-${oggi.slice(2).replace(/-/g, '')}-${Array.from(randomBytes(4), (b) => alfabeto[b % alfabeto.length]).join('')}`;
    const order = await crea('orders', {
      numero_ordine: numero,
      cliente: cliente.id,
      agente: agente?.id,
      agente_esterno: esterno?.id,
      data_ordine: testo(input.data) || oggi,
      stato: 'bozza',
      canale,
      totale,
      totale_imponibile: imponibile,
      iva,
      iva_percentuale: ivaPct,
      con_fattura: input.con_fattura !== false,
      stato_pagamento: 'da_incassare',
      note: testo(input.note) || undefined
    });
    try {
      for (const { nome: _nome, ...riga } of righe) await crea('order_items', { ordine: order.id, ...riga });
    } catch (err) {
      for (const r of await tutti('order_items', { filter: `ordine = "${order.id}"` })) await elimina('order_items', r.id).catch(() => {});
      await elimina('orders', order.id).catch(() => {});
      throw err;
    }
    await registro('orders', order.id, 'creato', `Ordine ${numero}`);

    let stato = 'bozza';
    if (input.conferma === true) {
      try {
        await cambiaStato({ ordine: order.id, stato: 'confermato', forza_giacenza: input.forza_giacenza });
        stato = 'confermato';
      } catch (err) {
        avvisi.push(`Creato ma NON confermato: ${err.message}${err.candidati ? ` ${JSON.stringify(err.candidati)}` : ''}`);
      }
    } else {
      avvisi.push('È in bozza: il magazzino non è stato toccato. Si conferma con cambia_stato_ordine.');
    }

    return {
      creato: true,
      ordine: numero,
      id: order.id,
      stato,
      cliente: cliente.ragione_sociale,
      venditore: agente
        ? { tipo: 'agente', nome: nomeUtente(agente) }
        : esterno
          ? { tipo: 'agente_esterno', nome: esterno.nome }
          : { tipo: 'diretto' },
      listino: canale === 'horeca' ? 'bar' : canale === 'ecommerce' ? 'online' : 'listino',
      con_fattura: input.con_fattura !== false,
      righe: righe.map((r) => ({ bottiglia: r.nome, quantita: r.quantita, prezzo: r.prezzo_unitario, sconto: r.sconto_percentuale || undefined, totale: r.totale_riga })),
      imponibile,
      iva,
      totale,
      avvisi,
      link: `${publicUrl}/ordini/${order.id}`
    };
  }

  /* ---------- Ricerca ---------- */

  async function cerca(input) {
    const q = testo(input.testo);
    if (!q) throw new Error('Scrivi cosa cercare.');
    const richieste = parole(q);
    const combacia = (...campi) => {
      const tuttoIlTesto = campi.map(norm).join(' ');
      return richieste.every((w) => tuttoIlTesto.includes(w));
    };
    const [clienti, prodotti, giacenze, utenti, esterni, ordini] = await Promise.all([
      tutti('clients'),
      tutti('products'),
      tutti('inventory'),
      agentiConAccesso(),
      tutti('agenti_esterni'),
      tutti('orders', { expand: 'cliente', sort: '-created' })
    ]);
    return {
      clienti: clienti
        .filter((c) => combacia(c.ragione_sociale, c.citta, c.email, c.telefono, c.partita_iva))
        .slice(0, 10)
        .map((c) => ({ ...vistaCliente(c), agente: utenti.find((u) => u.id === c.agente) ? nomeUtente(utenti.find((u) => u.id === c.agente)) : null })),
      bottiglie: prodotti
        .filter((p) => combacia(p.nome, p.sku, p.categoria))
        .map((p) => ({ ...vistaProdotto(p), giacenza: Number(giacenze.find((g) => g.prodotto === p.id)?.giacenza ?? 0) })),
      agenti_con_accesso: utenti.filter((u) => combacia(u.nome, u.cognome, u.email)).map((u) => ({ id: u.id, nome: nomeUtente(u), email: u.email })),
      agenti_senza_accesso: esterni.filter((a) => combacia(a.nome, a.paese, a.citta)).map((a) => ({ id: a.id, nome: a.nome, tipo: a.tipo })),
      ordini: ordini
        .filter((o) => combacia(o.numero_ordine, o.expand?.cliente?.ragione_sociale))
        .slice(0, 10)
        .map((o) => ({ numero: o.numero_ordine, cliente: o.expand?.cliente?.ragione_sociale, data: o.data_ordine, totale: o.totale, stato: o.stato }))
    };
  }

  /* ---------- Guardie sulle scritture generiche ---------- */

  /** Restituisce il motivo del rifiuto, oppure null se la scrittura grezza è sicura. */
  async function guardia(azione, collection, data, id) {
    const ha = (k) => data && Object.keys(data).some((x) => x === k || x === `${k}+` || x === `${k}-`);
    if (collection === 'orders') {
      if (azione === 'create') return 'Per creare un ordine usa crea_ordine: calcola prezzi e totali e collega cliente e venditore.';
      if (azione === 'update' && ha('stato')) return 'Lo stato si cambia con cambia_stato_ordine, che muove anche magazzino e provvigioni.';
      if (azione === 'delete') {
        const o = await uno('orders', id);
        if (o.stato !== 'bozza' && o.stato !== 'annullato') return 'Un ordine confermato non si elimina: annullalo con cambia_stato_ordine.';
        const mov = await tutti('inventory_movements', { filter: `ordine_rif = "${id}"` });
        const netto = mov.reduce((s, m) => s + (m.tipo === 'scarico' ? 1 : -1) * Number(m.quantita || 0), 0);
        if (netto > 0) return 'Questo ordine ha ancora merce scaricata: annullalo con cambia_stato_ordine prima di eliminarlo.';
      }
    }
    if (collection === 'order_items') {
      const ordine = data?.ordine || (id ? (await uno('order_items', id)).ordine : '');
      if (!ordine) return 'Serve l’ordine della riga.';
      if ((await uno('orders', ordine)).stato !== 'bozza') return 'Le righe si cambiano solo quando l’ordine è in bozza.';
    }
    if (collection === 'inventory_movements') return 'I movimenti si fanno con movimenta_magazzino, che aggiorna anche la giacenza.';
    if (collection === 'inventory' && (azione === 'delete' || ha('giacenza'))) return 'La giacenza cambia solo con movimenta_magazzino.';
    if (collection === 'inventory_lots' && ha('quantita')) return 'Le quantità dei lotti cambiano solo con i movimenti di magazzino.';
    if (collection === 'clients' && azione === 'create') return 'Per creare un cliente usa crea_cliente, che evita i doppioni.';
    if (collection === 'products' && azione === 'create') return 'Per creare una bottiglia usa crea_prodotto.';
    return null;
  }

  /** Dopo aver toccato una riga di una bozza, i totali dell'ordine tornano coerenti. */
  async function ricalcolaOrdine(ordineId) {
    const order = await uno('orders', ordineId);
    const righe = await tutti('order_items', { filter: `ordine = "${ordineId}"` });
    let imponibile = 0;
    for (const r of righe) {
      const totaleRiga = money(Number(r.quantita) * Number(r.prezzo_unitario) * (1 - Number(r.sconto_percentuale || 0) / 100));
      if (totaleRiga !== Number(r.totale_riga)) await aggiorna('order_items', r.id, { totale_riga: totaleRiga });
      imponibile = money(imponibile + totaleRiga);
    }
    const iva = money((imponibile * Number(order.iva_percentuale ?? 22)) / 100);
    await aggiorna('orders', ordineId, { totale_imponibile: imponibile, iva, totale: money(imponibile + iva) });
  }

  return { cerca, creaOrdine, cambiaStato, creaCliente, assegnaAgente, creaProdotto, movimenta, guardia, ricalcolaOrdine };
}

const rigaSchema = {
  type: 'object',
  properties: {
    prodotto: { type: 'string', description: 'Nome, codice SKU o id della bottiglia' },
    quantita: { type: 'integer', description: 'Numero di bottiglie' },
    prezzo: { type: 'number', description: 'Prezzo per bottiglia IVA esclusa. Se manca vale il listino.' },
    sconto: { type: 'number', description: 'Percentuale 0-100' }
  },
  required: ['prodotto', 'quantita'],
  additionalProperties: false
};

const clienteProps = {
  nome: { type: 'string', description: 'Nome del locale o ragione sociale' },
  tipo: { type: 'string', enum: TIPI_CLIENTE, description: 'horeca = bar e ristoranti, ecommerce = privato, distributore' },
  citta: { type: 'string' },
  telefono: { type: 'string' },
  email: { type: 'string' },
  partita_iva: { type: 'string' },
  codice_fiscale: { type: 'string' },
  codice_sdi: { type: 'string' },
  pec: { type: 'string' },
  referente: { type: 'string' },
  indirizzo: { type: 'string' },
  provincia: { type: 'string' },
  cap: { type: 'string' },
  note: { type: 'string' },
  crea_comunque: { type: 'boolean', description: 'Solo se l’utente conferma che non è un doppione' }
};

export const flowTools = [
  {
    name: 'cerca',
    description: 'Cerca per nome in un colpo solo tra clienti, bottiglie (con giacenza), agenti e ordini. Usalo prima di scrivere quando non sei sicuro.',
    readOnly: true,
    inputSchema: { type: 'object', properties: { testo: { type: 'string' } }, required: ['testo'], additionalProperties: false }
  },
  {
    name: 'crea_ordine',
    description:
      'Crea un ordine completo: cliente (esistente o nuovo), bottiglie, chi ha venduto, fattura sì o no, ed eventualmente lo conferma scalando il magazzino. È l’unico modo per creare un ordine. Nasce in bozza se conferma non è true.',
    readOnly: false,
    inputSchema: {
      type: 'object',
      properties: {
        cliente: { type: 'string', description: 'Nome o id di un cliente esistente' },
        nuovo_cliente: { type: 'object', properties: clienteProps, required: ['nome'], additionalProperties: false },
        righe: { type: 'array', items: rigaSchema },
        venditore: {
          type: 'object',
          description: 'Se manca: l’agente del cliente, altrimenti diretto.',
          properties: {
            tipo: { type: 'string', enum: ['diretto', 'agente', 'agente_esterno'], description: 'agente = entra nel gestionale e matura provvigioni. agente_esterno = scheda senza accesso o importatore.' },
            chi: { type: 'string', description: 'Nome, email o id' }
          },
          required: ['tipo'],
          additionalProperties: false
        },
        conferma: { type: 'boolean', description: 'true = conferma subito e scala il magazzino. Solo se l’utente dice che la vendita è fatta.' },
        con_fattura: { type: 'boolean', description: 'Default true. false per vendite senza fattura.' },
        listino: { type: 'string', enum: ['bar', 'online', 'listino'], description: 'Se manca dipende dal tipo di cliente' },
        note: { type: 'string' },
        data: { type: 'string', description: 'YYYY-MM-DD, default oggi' },
        iva_percentuale: { type: 'number', description: 'Default 22' },
        assegna_cliente: { type: 'boolean', description: 'Default true: un cliente senza agente passa a chi ha venduto' },
        forza_giacenza: { type: 'boolean' },
        ripeti: { type: 'boolean' }
      },
      required: ['righe'],
      additionalProperties: false
    }
  },
  {
    name: 'cambia_stato_ordine',
    description:
      'Avanza o annulla un ordine: confermato scala il magazzino, spedito, consegnato (matura la provvigione se senza fattura), annullato rimette la merce e storna le provvigioni.',
    readOnly: false,
    inputSchema: {
      type: 'object',
      properties: {
        ordine: { type: 'string', description: 'Numero ordine (ORD-…) o id' },
        stato: { type: 'string', enum: ['confermato', 'spedito', 'consegnato', 'annullato'] },
        forza_giacenza: { type: 'boolean' }
      },
      required: ['ordine', 'stato'],
      additionalProperties: false
    }
  },
  {
    name: 'crea_cliente',
    description: 'Crea un cliente controllando prima i doppioni. agente è facoltativo e deve essere un agente con accesso.',
    readOnly: false,
    inputSchema: {
      type: 'object',
      properties: { ...clienteProps, agente: { type: 'string', description: 'Nome, email o id dell’agente che lo segue' } },
      required: ['nome'],
      additionalProperties: false
    }
  },
  {
    name: 'assegna_agente_cliente',
    description: 'Dice quale agente segue un cliente. agente «nessuno» lo rende diretto.',
    readOnly: false,
    inputSchema: {
      type: 'object',
      properties: { cliente: { type: 'string' }, agente: { type: 'string' } },
      required: ['cliente', 'agente'],
      additionalProperties: false
    }
  },
  {
    name: 'movimenta_magazzino',
    description: 'Carico (merce arrivata, apre un lotto), scarico (rotture, omaggi, campioni) o conta (quantità reale sullo scaffale). Per le vendite usa crea_ordine.',
    readOnly: false,
    inputSchema: {
      type: 'object',
      properties: {
        prodotto: { type: 'string', description: 'Nome, SKU o id' },
        tipo: { type: 'string', enum: ['carico', 'scarico', 'conta'] },
        quantita: { type: 'integer' },
        causale: { type: 'string' },
        prezzo_unitario: { type: 'number', description: 'Costo per bottiglia, solo sul carico' },
        lotto_dogana: { type: 'string' },
        forza_giacenza: { type: 'boolean' }
      },
      required: ['prodotto', 'tipo', 'quantita'],
      additionalProperties: false
    }
  },
  {
    name: 'crea_prodotto',
    description: 'Crea una bottiglia a catalogo, con le eventuali bottiglie già in magazzino. Prezzi IVA esclusa.',
    readOnly: false,
    inputSchema: {
      type: 'object',
      properties: {
        nome: { type: 'string' },
        categoria: { type: 'string', enum: CATEGORIE },
        prezzo_bar: { type: 'number' },
        prezzo_online: { type: 'number' },
        prezzo_listino: { type: 'number' },
        formato_ml: { type: 'number' },
        gradi: { type: 'number' },
        sku: { type: 'string' },
        descrizione: { type: 'string' },
        bottiglie_iniziali: { type: 'integer' },
        crea_comunque: { type: 'boolean' }
      },
      required: ['nome', 'categoria', 'prezzo_bar', 'prezzo_online'],
      additionalProperties: false
    }
  }
];

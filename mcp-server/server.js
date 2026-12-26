/**
 * Server MCP remoto per Claude e ChatGPT.
 * Gira online e parla con PocketBase di produzione. Non è un plugin locale.
 *
 * Auth:
 *  - Claude: header fisso `Authorization: Bearer <MCP_TOKEN>` (oppure `X-ERP-Key`)
 *  - ChatGPT: OAuth (la pagina di consenso chiede la stessa chiave)
 *
 * Variabili: MCP_TOKEN, PUBLIC_URL, POCKETBASE_URL, POCKETBASE_ADMIN_EMAIL, POCKETBASE_ADMIN_PASSWORD
 */
import { createServer } from 'node:http';
import { createHmac, createHash, timingSafeEqual, randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import PocketBase from 'pocketbase';
import { Chiarimento, createFlows, flowTools } from './flussi.js';
import { chiaviSito, createShopSync } from './sito.js';

loadFallbackEnv();

const PORT = parseInt(process.env.PORT || '8787', 10);
const HOST = process.env.HOST || '127.0.0.1';
const PUBLIC_URL = (process.env.PUBLIC_URL || `http://127.0.0.1:${PORT}`).replace(/\/$/, '');
const MCP_URL = `${PUBLIC_URL}/mcp`;
const PB_URL = process.env.POCKETBASE_URL || process.env.PUBLIC_POCKETBASE_URL || '';
const PB_EMAIL = process.env.POCKETBASE_ADMIN_EMAIL || '';
const PB_PASSWORD = process.env.POCKETBASE_ADMIN_PASSWORD || '';
const SECRET = process.env.MCP_TOKEN || '';
const PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];

if (!SECRET || !PB_URL || !PB_EMAIL || !PB_PASSWORD) {
  console.error('Mancano MCP_TOKEN, POCKETBASE_URL, POCKETBASE_ADMIN_EMAIL o POCKETBASE_ADMIN_PASSWORD');
  process.exit(1);
}

const pb = new PocketBase(PB_URL);
pb.autoCancellation(false);

const ALLOWED_REDIRECT_HOSTS = new Set([
  'claude.ai',
  'claude.com',
  'chatgpt.com',
  'chat.openai.com',
  'openai.com',
  'localhost',
  '127.0.0.1'
]);

const INSTRUCTIONS = [
  'ERP Spirito Alchemico su PocketBase di produzione. Le scritture sono reali e immediate. Rispondi in italiano.',
  '',
  'COME FARE LE COSE (usa sempre lo strumento dedicato):',
  '- Trovare qualcosa per nome: cerca.',
  '- Registrare un ordine o una vendita: crea_ordine, in una sola chiamata (cliente o nuovo_cliente, righe, venditore, con_fattura, conferma).',
  '- Confermare, spedire, consegnare o annullare: cambia_stato_ordine.',
  '- Nuovo cliente senza ordine: crea_cliente. Cambiare chi lo segue: assegna_agente_cliente.',
  '- Merce arrivata, rotta, omaggiata o contata: movimenta_magazzino. Fattura fornitore incollata: carica_fattura_fornitore.',
  '- Nuova bottiglia: crea_prodotto.',
  '',
  'CHI È CHI:',
  '- agente = utente con email e password, entra nel gestionale, segue clienti e matura provvigioni. Si crea con create_user.',
  '- agente_esterno = scheda senza accesso (in Italia: crea_agente_esterno; importatore estero con paese: crea_agente_estero). Non segue clienti nel campo agente e non matura provvigioni. Su un ordine si indica con venditore tipo agente_esterno. La sua merce in conto si gestisce con spedisci_ad_agente, registra_vendita_agente, imposta_prezzo_agente.',
  '- Colella non è un agente: ha una giacenza sua. spedisci_a_colella, registra_vendita_colella, imposta_prezzo_colella.',
  '- cliente = chi compra. Un prospect del CRM (crm_contatti) non è ancora un cliente: impostando stato acquisito il cliente si crea da solo, non crearlo a mano.',
  '',
  'QUANDO CHIEDERE: se uno strumento risponde con dei candidati, o manca un dato che non puoi sapere (quale agente, quale bottiglia, quanto costa), chiedi all’utente. Non inventare e non forzare con crea_comunque, forza_giacenza o ripeti senza il suo sì.',
  'conferma: true solo se la vendita è certa; altrimenti lascia la bozza e dillo.',
  '',
  'REGOLE:',
  '- Prezzi sempre IVA esclusa.',
  '- con_fattura false = vendita senza fattura: niente proforma, la provvigione matura alla consegna. Con fattura la provvigione matura quando la fattura è pagata. Si cambia solo in bozza.',
  '- orders.stato è la spedizione; orders.stato_pagamento (da_incassare, parziale, pagato) è indipendente, si cambia con update_record e non muove il magazzino.',
  '- La fatturazione ai clienti è sospesa: si crea solo la proforma. PDF di fattura o ricevuta si allegano con attach_order_file e si leggono con get_order_file.',
  '- Il costo di una bottiglia sta sul lotto. Per la fattura fornitore usa il prezzo unitario senza IVA e abbina per SKU o nome esatto. Lo strumento non crea la spesa: l’uscita (expenses) resta a parte; documento fattura, scontrino o nessuno.',
  '- CRM, collection crm_contatti: tipo ristorante, contatto, agente, distributore, sommelier, persona_di_spicco; stato da_contattare, da_chiamare, contattato, in_trattativa, acquisito, non_interessato. Ristorante e distributore richiedono ragione_sociale.',
  '- Per eliminare passa confirm esattamente DELETE, solo se l’utente lo ha chiesto. I filtri usano la sintassi PocketBase, per esempio ragione_sociale ~ "Bar". Non inventare id.'
].join('\n');

function loadFallbackEnv() {
  const path = resolve(dirname(fileURLToPath(import.meta.url)), '../.env.local');
  if (!existsSync(path)) return;
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    const t = line.trim();
    if (!t || t.startsWith('#') || !t.includes('=')) continue;
    const i = t.indexOf('=');
    const k = t.slice(0, i).trim();
    if (!(k in process.env) || process.env[k] === '') process.env[k] = t.slice(i + 1).trim();
  }
}

function b64url(value) {
  const buf = Buffer.isBuffer(value) ? value : Buffer.from(value);
  return buf.toString('base64url');
}

function sign(payload) {
  const body = b64url(JSON.stringify(payload));
  const sig = createHmac('sha256', SECRET).update(body).digest('base64url');
  return `${body}.${sig}`;
}

function verify(token) {
  if (typeof token !== 'string' || !token.includes('.')) return null;
  const i = token.lastIndexOf('.');
  const body = token.slice(0, i);
  const sig = token.slice(i + 1);
  const expected = createHmac('sha256', SECRET).update(body).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (payload.exp && payload.exp < Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch {
    return null;
  }
}

function safeEqual(a, b) {
  const ba = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

function bearer(req) {
  const header = req.headers.authorization || '';
  if (header.startsWith('Bearer ')) return header.slice(7).trim();
  const key = req.headers['x-erp-key'];
  return typeof key === 'string' ? key.trim() : '';
}

function authorized(req) {
  const token = bearer(req);
  if (!token) return false;
  if (safeEqual(token, SECRET)) return true;
  const payload = verify(token);
  return payload?.typ === 'access';
}

function redirectHostOk(uri) {
  try {
    const url = new URL(uri);
    if (url.protocol !== 'https:' && url.hostname !== 'localhost' && url.hostname !== '127.0.0.1') return false;
    return ALLOWED_REDIRECT_HOSTS.has(url.hostname);
  } catch {
    return false;
  }
}

function pkce(verifier, challenge) {
  const hash = createHash('sha256').update(verifier).digest('base64url');
  return safeEqual(hash, challenge);
}

async function ensureAuth() {
  if (pb.authStore.isValid) return;
  try {
    await pb.collection('_superusers').authWithPassword(PB_EMAIL, PB_PASSWORD);
  } catch {
    await pb.admins.authWithPassword(PB_EMAIL, PB_PASSWORD);
  }
}

async function withPb(fn) {
  await ensureAuth();
  try {
    return await fn();
  } catch (err) {
    const status = err?.status || err?.response?.status;
    if (status === 401) {
      pb.authStore.clear();
      await ensureAuth();
      return fn();
    }
    throw err;
  }
}

let schemaCache = { at: 0, items: [] };

async function collections() {
  if (Date.now() - schemaCache.at < 60_000 && schemaCache.items.length) return schemaCache.items;
  const all = await withPb(() => pb.collections.getFullList());
  schemaCache = {
    at: Date.now(),
    items: all.filter((c) => c.name && !c.name.startsWith('_') && c.type !== 'view')
  };
  return schemaCache.items;
}

async function assertCollection(name) {
  if (!/^[a-zA-Z0-9_]+$/.test(name || '')) throw new Error('Nome collection non valido');
  const list = await collections();
  const col = list.find((c) => c.name === name);
  if (!col) throw new Error(`Collection sconosciuta: ${name}`);
  return col;
}

function fieldSummary(col) {
  return (col.fields || col.schema || [])
    .filter((f) => f.type !== 'autodate')
    .map((f) => {
      if (f.type === 'password') return `${f.name}:password (obbligatoria in creazione; passwordConfirm deve essere uguale)`;
      const rel = f.type === 'relation' ? ` -> ${f.collectionId || 'relation'}` : '';
      const values = f.type === 'select' && f.values ? ` [${f.values.join('|')}]` : '';
      return `${f.name}:${f.type}${f.required ? '*' : ''}${values}${rel}`;
    });
}

function clip(value) {
  const text = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
  if (text.length <= 80_000) return text;
  return `${text.slice(0, 80_000)}\n…[troncato]`;
}

function pbError(err) {
  const data = err?.response?.data || err?.data;
  const dataText = data && typeof data === 'object' && Object.keys(data).length ? JSON.stringify(data) : '';
  const status = err?.status || err?.response?.status;
  const msg = [status ? `HTTP ${status}` : '', dataText, err?.message].filter(Boolean).join(' — ');
  return (msg || 'Errore PocketBase').slice(0, 2000);
}

const tools = [
  ...flowTools,
  {
    name: 'list_collections',
    description: 'Elenca le collection dell’ERP e i campi. Usala prima di scrivere, per conoscere nomi e tipi.',
    readOnly: true,
    inputSchema: { type: 'object', properties: {}, additionalProperties: false }
  },
  {
    name: 'list_records',
    description: 'Legge record. Filtri in sintassi PocketBase. perPage massimo 50.',
    readOnly: true,
    inputSchema: {
      type: 'object',
      properties: {
        collection: { type: 'string' },
        filter: { type: 'string', description: 'Filtro PocketBase, es. stato = "bozza"' },
        sort: { type: 'string', description: 'Es. -created' },
        page: { type: 'integer' },
        perPage: { type: 'integer' },
        expand: { type: 'string', description: 'Relazioni da espandere, es. cliente,agente' }
      },
      required: ['collection'],
      additionalProperties: false
    }
  },
  {
    name: 'get_record',
    description: 'Legge un record per id.',
    readOnly: true,
    inputSchema: {
      type: 'object',
      properties: {
        collection: { type: 'string' },
        id: { type: 'string' },
        expand: { type: 'string' }
      },
      required: ['collection', 'id'],
      additionalProperties: false
    }
  },
  {
    name: 'create_user',
    description:
      'Crea un utente che entra nel gestionale, con email e password. Solo per chi lo usa davvero. Chi non entra si crea con crea_agente_esterno o crea_agente_estero, senza mail. ruolo default agente. Se ometti password ne genera una e la restituisce una sola volta.',
    readOnly: false,
    inputSchema: {
      type: 'object',
      properties: {
        email: { type: 'string' },
        nome: { type: 'string' },
        cognome: { type: 'string' },
        ruolo: { type: 'string', description: 'agente, magazziniere o admin. Default agente.' },
        password: { type: 'string', description: 'Almeno 8 caratteri. Se manca, viene generata.' },
        provvigione_percentuale: { type: 'number' },
        agente_padre: { type: 'string', description: 'Id dell’agente sopra, solo per ruolo agente.' }
      },
      required: ['email', 'nome'],
      additionalProperties: false
    }
  },
  {
    name: 'create_record',
    description:
      'Crea un record in una collection generica (spese, note, task, CRM, proforma). Ordini, clienti, bottiglie, movimenti e utenti hanno i loro strumenti: qui vengono rifiutati.',
    readOnly: false,
    inputSchema: {
      type: 'object',
      properties: {
        collection: { type: 'string' },
        data: { type: 'object', additionalProperties: true }
      },
      required: ['collection', 'data'],
      additionalProperties: false
    }
  },
  {
    name: 'update_record',
    description:
      'Aggiorna i campi indicati di un record esistente. Gli altri campi restano. Su crm_contatti, stato acquisito crea o collega il cliente.',
    readOnly: false,
    inputSchema: {
      type: 'object',
      properties: {
        collection: { type: 'string' },
        id: { type: 'string' },
        data: { type: 'object', additionalProperties: true }
      },
      required: ['collection', 'id', 'data'],
      additionalProperties: false
    }
  },
  {
    name: 'delete_record',
    description: 'Elimina un record. Obbligatorio confirm = DELETE. È definitivo sul database di produzione.',
    readOnly: false,
    inputSchema: {
      type: 'object',
      properties: {
        collection: { type: 'string' },
        id: { type: 'string' },
        confirm: { type: 'string', description: 'Deve essere esattamente DELETE' }
      },
      required: ['collection', 'id', 'confirm'],
      additionalProperties: false
    }
  },
  {
    name: 'list_order_files',
    description: 'Elenca i file allegati a un ordine: proforma, fattura, ricevuta o altro.',
    readOnly: true,
    inputSchema: {
      type: 'object',
      properties: { ordine: { type: 'string' } },
      required: ['ordine'],
      additionalProperties: false
    }
  },
  {
    name: 'get_order_file',
    description: 'Restituisce un file allegato all’ordine, in base64. Usalo per leggere la proforma o una fattura PDF.',
    readOnly: true,
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string', description: 'Id del record order_files' } },
      required: ['id'],
      additionalProperties: false
    }
  },
  {
    name: 'attach_order_file',
    description: 'Allega un PDF o un altro file a un ordine. tipo: fattura, ricevuta, proforma, altro. Il contenuto è base64.',
    readOnly: false,
    inputSchema: {
      type: 'object',
      properties: {
        ordine: { type: 'string' },
        tipo: { type: 'string' },
        filename: { type: 'string' },
        base64: { type: 'string' },
        nota: { type: 'string' }
      },
      required: ['ordine', 'tipo', 'filename', 'base64'],
      additionalProperties: false
    }
  },
  {
    name: 'spedisci_a_colella',
    description: 'Scala il magazzino nostro e carica la stessa quantità sulla giacenza di Colella.',
    readOnly: false,
    inputSchema: {
      type: 'object',
      properties: {
        prodotto: { type: 'string' },
        quantita: { type: 'number' },
        note: { type: 'string' }
      },
      required: ['prodotto', 'quantita'],
      additionalProperties: false
    }
  },
  {
    name: 'registra_vendita_colella',
    description: 'Registra una vendita di Colella. Scala solo la sua giacenza, senza provvigione. con_fattura di default false.',
    readOnly: false,
    inputSchema: {
      type: 'object',
      properties: {
        prodotto: { type: 'string' },
        quantita: { type: 'number' },
        prezzo: { type: 'number' },
        data: { type: 'string', description: 'YYYY-MM-DD' },
        note: { type: 'string' },
        con_fattura: { type: 'boolean' }
      },
      required: ['prodotto', 'quantita', 'prezzo'],
      additionalProperties: false
    }
  },
  {
    name: 'imposta_prezzo_colella',
    description: 'Imposta o corregge il prezzo a cui Colella vende un prodotto. Non muove la giacenza.',
    readOnly: false,
    inputSchema: {
      type: 'object',
      properties: {
        prodotto: { type: 'string' },
        prezzo: { type: 'number' }
      },
      required: ['prodotto', 'prezzo'],
      additionalProperties: false
    }
  },
  {
    name: 'carica_fattura_fornitore',
    description: 'Carica in magazzino le righe di una fattura fornitore già letta. Ogni riga apre un lotto con il suo prezzo unitario. Non crea la spesa.',
    readOnly: false,
    inputSchema: {
      type: 'object',
      properties: {
        fornitore: { type: 'string' },
        numero: { type: 'string' },
        data: { type: 'string' },
        note: { type: 'string' },
        filename: { type: 'string' },
        base64: { type: 'string' },
        righe: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              sku: { type: 'string' },
              nome: { type: 'string' },
              prodotto: { type: 'string' },
              quantita: { type: 'number' },
              prezzo_unitario: { type: 'number' },
              lotto_dogana: { type: 'string' }
            },
            required: ['quantita', 'prezzo_unitario']
          }
        }
      },
      required: ['righe'],
      additionalProperties: false
    }
  },
  {
    name: 'crea_agente_esterno',
    description: 'Crea un agente in Italia che non usa il gestionale. Nessuna email e nessuna password. Non è un utente.',
    readOnly: false,
    inputSchema: {
      type: 'object',
      properties: {
        nome: { type: 'string' },
        citta: { type: 'string' },
        note: { type: 'string' }
      },
      required: ['nome'],
      additionalProperties: false
    }
  },
  {
    name: 'crea_agente_estero',
    description: 'Crea un importatore estero, senza email e senza password. Non è un utente e non entra nel gestionale.',
    readOnly: false,
    inputSchema: {
      type: 'object',
      properties: {
        nome: { type: 'string' },
        paese: { type: 'string' },
        citta: { type: 'string' },
        note: { type: 'string' }
      },
      required: ['nome', 'paese'],
      additionalProperties: false
    }
  },
  {
    name: 'spedisci_ad_agente',
    description: 'Scala il magazzino nostro e carica la stessa quantità sulla giacenza di un agente esterno.',
    readOnly: false,
    inputSchema: {
      type: 'object',
      properties: {
        agente: { type: 'string' },
        prodotto: { type: 'string' },
        quantita: { type: 'number' },
        note: { type: 'string' }
      },
      required: ['agente', 'prodotto', 'quantita'],
      additionalProperties: false
    }
  },
  {
    name: 'registra_vendita_agente',
    description: 'Segna una vendita fatta dall’agente esterno. Scala solo la sua giacenza e non crea provvigione.',
    readOnly: false,
    inputSchema: {
      type: 'object',
      properties: {
        agente: { type: 'string' },
        prodotto: { type: 'string' },
        quantita: { type: 'number' },
        prezzo: { type: 'number' },
        data: { type: 'string' },
        note: { type: 'string' },
        con_fattura: { type: 'boolean' }
      },
      required: ['agente', 'prodotto', 'quantita', 'prezzo'],
      additionalProperties: false
    }
  },
  {
    name: 'imposta_prezzo_agente',
    description: 'Imposta il prezzo a cui un agente esterno rivende un prodotto. Non muove la giacenza.',
    readOnly: false,
    inputSchema: {
      type: 'object',
      properties: {
        agente: { type: 'string' },
        prodotto: { type: 'string' },
        prezzo: { type: 'number' }
      },
      required: ['agente', 'prodotto', 'prezzo'],
      additionalProperties: false
    }
  }
];

const flows = createFlows({ pb, withPb, consumeLots, nextLotNumber, formatLotto, ymdRome, publicUrl: PUBLIC_URL });
const FLOW_HANDLERS = {
  cerca: flows.cerca,
  crea_ordine: flows.creaOrdine,
  cambia_stato_ordine: flows.cambiaStato,
  crea_cliente: flows.creaCliente,
  assegna_agente_cliente: flows.assegnaAgente,
  movimenta_magazzino: flows.movimenta,
  crea_prodotto: flows.creaProdotto
};

const RUOLI = new Set(['admin', 'agente', 'magazziniere']);

async function createUser(input) {
  const src = input || {};
  const email = String(src.email || '').trim();
  const nome = String(src.nome || '').trim();
  const cognome = String(src.cognome || '').trim();
  const ruolo = src.ruolo ? String(src.ruolo) : 'agente';
  if (!email || !nome) throw new Error('Servono email e nome');
  if (!RUOLI.has(ruolo)) throw new Error('ruolo deve essere admin, agente o magazziniere');
  const password = src.password ? String(src.password) : randomBytes(9).toString('base64url');
  if (password.length < 8) throw new Error('La password deve avere almeno 8 caratteri');
  const data = {
    email,
    password,
    passwordConfirm: password,
    nome,
    cognome,
    ruolo,
    emailVisibility: true,
    verified: true
  };
  if (ruolo === 'agente') {
    data.provvigione_percentuale = Number(src.provvigione_percentuale) || 0;
    if (src.agente_padre) data.agente_padre = String(src.agente_padre);
  }
  const row = await withPb(() => pb.collection('users').create(data));
  return { id: row.id, email: row.email, nome: row.nome, cognome: row.cognome, ruolo: row.ruolo, password };
}

const CRM_TIPI = new Set(['ristorante', 'contatto', 'agente', 'distributore', 'sommelier', 'persona_di_spicco']);
const CRM_STATI = new Set(['da_contattare', 'da_chiamare', 'contattato', 'in_trattativa', 'acquisito', 'non_interessato']);
const CRM_FONTI = new Set(['fiera', 'referral', 'sito', 'telefono', 'visita', 'social', 'altro']);
const CRM_ORG = new Set(['ristorante', 'distributore']);
const CRM_PERSON = new Set(['sommelier', 'agente', 'persona_di_spicco']);
const CRM_FONTE = {
  fiera: 'Fiera',
  referral: 'Referral',
  sito: 'Sito',
  telefono: 'Telefono',
  visita: 'Visita',
  social: 'Social',
  altro: 'Altro'
};

function crmText(value) {
  return String(value ?? '').trim();
}
function crmBlank(value) {
  const trimmed = crmText(value);
  return trimmed || undefined;
}
function crmCompact(value) {
  return crmText(value).replace(/\s+/g, '').toUpperCase();
}

function crmClientTipo(record) {
  if (record.tipo === 'ristorante' || record.tipo === 'contatto') return 'horeca';
  if (record.tipo === 'distributore') return 'distributore';
  if (CRM_PERSON.has(record.tipo) && crmText(record.ragione_sociale)) return 'horeca';
  return null;
}

function prepareCrmWrite(data, current) {
  const merged = { ...(current || {}), ...data };
  if (data.tipo != null && !CRM_TIPI.has(data.tipo)) {
    throw new Error('tipo non valido. Usa ristorante, contatto, agente, distributore, sommelier o persona_di_spicco');
  }
  if (!current && !CRM_TIPI.has(merged.tipo)) {
    throw new Error('Sul CRM il tipo è obbligatorio');
  }
  if (data.stato != null && !CRM_STATI.has(data.stato)) {
    throw new Error('stato non valido. Usa da_contattare, da_chiamare, contattato, in_trattativa, acquisito o non_interessato');
  }
  if (data.fonte != null && data.fonte !== '' && !CRM_FONTI.has(data.fonte)) {
    throw new Error('fonte non valida');
  }
  const touchesIdentity = !current || 'nome' in data || 'ragione_sociale' in data || 'tipo' in data;
  if (touchesIdentity) {
    const nome = crmText(merged.nome);
    const company = crmText(merged.ragione_sociale);
    if (CRM_ORG.has(merged.tipo) && !company) throw new Error('Ragione sociale obbligatoria per ristorante e distributore');
    if (merged.tipo === 'contatto' && !nome && !company) throw new Error('Indica almeno il nome o la ragione sociale');
    if (CRM_PERSON.has(merged.tipo) && !nome) throw new Error('Nome obbligatorio');
  }
  if ('email' in data && crmText(data.email) && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(crmText(data.email))) {
    throw new Error('Email non valida');
  }
  if ('pec' in data && crmText(data.pec) && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(crmText(data.pec))) {
    throw new Error('PEC non valida');
  }
  if ('partita_iva' in data) {
    data.partita_iva = crmCompact(data.partita_iva);
    if (data.partita_iva && !/^(IT)?\d{11}$/.test(data.partita_iva)) throw new Error('Partita IVA non valida');
  }
  if ('codice_fiscale' in data) {
    data.codice_fiscale = crmCompact(data.codice_fiscale);
    if (data.codice_fiscale && !/^(\d{11}|[A-Z0-9]{16})$/.test(data.codice_fiscale)) throw new Error('Codice fiscale non valido');
  }
  if ('codice_sdi' in data) {
    data.codice_sdi = crmCompact(data.codice_sdi);
    if (data.codice_sdi && !/^[A-Z0-9]{7}$/.test(data.codice_sdi)) throw new Error('Il codice SDI ha 7 caratteri');
  }
  if ('cap' in data && crmText(data.cap) && !/^\d{5}$/.test(crmText(data.cap))) throw new Error('CAP non valido');
  if ('provincia' in data) {
    data.provincia = crmText(data.provincia).toUpperCase();
    if (data.provincia && !/^[A-Z]{2}$/.test(data.provincia)) throw new Error('Usa la sigla della provincia, per esempio MI');
  }
}

function crmClientePayload(record) {
  const ragione = crmText(record.ragione_sociale) || crmText(record.nome);
  const tipo = crmClientTipo(record);
  if (!ragione || !tipo) throw new Error('Questo contatto non ha i dati per diventare un cliente');
  const noteParts = [];
  if (crmText(record.note)) noteParts.push(crmText(record.note));
  if (record.fonte && CRM_FONTE[record.fonte]) {
    const detail = crmText(record.fonte_dettaglio);
    noteParts.push(`Fonte CRM: ${CRM_FONTE[record.fonte]}${detail ? ` — ${detail}` : ''}`);
  }
  const nome = crmText(record.nome);
  const data = {
    ragione_sociale: ragione,
    tipo,
    partita_iva: crmBlank(crmCompact(record.partita_iva)),
    codice_fiscale: crmBlank(crmCompact(record.codice_fiscale)),
    codice_sdi: crmBlank(crmCompact(record.codice_sdi)),
    pec: crmBlank(record.pec),
    indirizzo: crmBlank(record.indirizzo),
    citta: crmBlank(record.citta),
    provincia: crmBlank(record.provincia)?.toUpperCase(),
    cap: crmBlank(record.cap),
    telefono: crmBlank(record.telefono),
    email: crmBlank(record.email),
    referente: crmBlank(record.referente) || (nome && nome !== ragione ? nome : undefined),
    note: noteParts.length ? noteParts.join('\n\n') : undefined,
    agente: record.agente || undefined
  };
  for (const key of Object.keys(data)) if (data[key] === undefined) delete data[key];
  return data;
}

async function findClientByPiva(piva) {
  if (!piva) return null;
  try {
    return await withPb(() => pb.collection('clients').getFirstListItem(`partita_iva = "${piva}"`));
  } catch (err) {
    if (err?.status === 404) return null;
    throw err;
  }
}

/** Stesso passaggio della pagina CRM: Acquisito crea o collega un solo cliente. */
async function acquireCrm(id) {
  const fresh = await withPb(() => pb.collection('crm_contatti').getOne(id));
  const mapping = crmClientTipo(fresh);
  if (!mapping) {
    const record = await withPb(() => pb.collection('crm_contatti').update(id, { stato: 'acquisito' }));
    return { contatto: record, clienteId: null, clienteCreato: false, clienteGiaEsistente: false, soloPersona: true };
  }
  if (fresh.cliente) {
    try {
      const existing = await withPb(() => pb.collection('clients').getOne(fresh.cliente));
      const record = await withPb(() =>
        pb.collection('crm_contatti').update(id, { stato: 'acquisito', cliente: existing.id })
      );
      return { contatto: record, clienteId: existing.id, clienteCreato: false, clienteGiaEsistente: true, soloPersona: false };
    } catch (err) {
      if (err?.status !== 404) throw err;
    }
  }
  const piva = crmCompact(fresh.partita_iva);
  const byPiva = await findClientByPiva(piva);
  if (byPiva) {
    const record = await withPb(() =>
      pb.collection('crm_contatti').update(id, { stato: 'acquisito', cliente: byPiva.id })
    );
    return { contatto: record, clienteId: byPiva.id, clienteCreato: false, clienteGiaEsistente: true, soloPersona: false };
  }
  const created = await withPb(() => pb.collection('clients').create(crmClientePayload(fresh)));
  const record = await withPb(() =>
    pb.collection('crm_contatti').update(id, { stato: 'acquisito', cliente: created.id })
  );
  return { contatto: record, clienteId: created.id, clienteCreato: true, clienteGiaEsistente: false, soloPersona: false };
}

const ORDER_FILE_TIPI = new Set(['proforma', 'fattura', 'ricevuta', 'altro']);

function ymdRome(date = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome' }).format(date);
}

function money2(value) {
  return Math.round(Number(value) * 100) / 100;
}

function assertNoFatturaCliente(data) {
  if (data?.tipo && data.tipo !== 'proforma') {
    throw new Error('Fatturazione sospesa. Si crea solo la proforma. La fattura PDF si allega all’ordine con attach_order_file.');
  }
}

async function colellaRow(prodotto) {
  try {
    return await withPb(() => pb.collection('colella_giacenze').getFirstListItem(`prodotto = "${prodotto}"`));
  } catch (err) {
    if (err?.status === 404) return null;
    throw err;
  }
}

async function saveColellaQty(prodotto, quantita, prezzo) {
  const current = await colellaRow(prodotto);
  if (current) {
    const data = { quantita };
    if (prezzo != null) data.prezzo = prezzo;
    return withPb(() => pb.collection('colella_giacenze').update(current.id, data));
  }
  return withPb(() => pb.collection('colella_giacenze').create({ prodotto, quantita, prezzo: prezzo ?? 0 }));
}

async function shipColella(input) {
  const prodotto = String(input?.prodotto || '');
  const qty = Math.floor(Number(input?.quantita));
  if (!/^[A-Za-z0-9]{1,50}$/.test(prodotto) || qty <= 0) throw new Error('Servono prodotto e quantità.');
  const invList = await withPb(() => pb.collection('inventory').getFullList({ filter: `prodotto = "${prodotto}"` }));
  const have = Number(invList[0]?.giacenza ?? 0);
  if (have < qty) throw new Error(`In magazzino ci sono ${have} pezzi: non bastano per spedirne ${qty}.`);
  const current = await colellaRow(prodotto);
  const before = Number(current?.quantita ?? 0);
  await saveColellaQty(prodotto, before + qty);
  try {
    await withPb(() =>
      pb.collection('inventory_movements').create({
        prodotto,
        tipo: 'scarico',
        quantita: qty,
        causale: `Spedizione a Colella${input.note ? ` · ${input.note}` : ''}`
      })
    );
    if (invList[0]) await withPb(() => pb.collection('inventory').update(invList[0].id, { 'giacenza-': qty }));
    else await withPb(() => pb.collection('inventory').create({ prodotto, giacenza: -qty, giacenza_minima: 0 }));
    await consumeLots(prodotto, qty);
    const movimento = await withPb(() =>
      pb.collection('colella_movimenti').create({
        prodotto,
        tipo: 'spedizione',
        quantita: qty,
        data: ymdRome(),
        note: input.note || undefined,
        con_fattura: false
      })
    );
    return { prodotto, quantitaColella: before + qty, movimento: movimento.id };
  } catch (err) {
    await saveColellaQty(prodotto, before);
    throw err;
  }
}

async function sellColella(input) {
  const prodotto = String(input?.prodotto || '');
  const qty = Math.floor(Number(input?.quantita));
  const prezzo = money2(input?.prezzo);
  if (!/^[A-Za-z0-9]{1,50}$/.test(prodotto) || qty <= 0) throw new Error('Servono prodotto e quantità.');
  if (!Number.isFinite(prezzo) || prezzo < 0) throw new Error('Prezzo non valido.');
  const current = await colellaRow(prodotto);
  const have = Number(current?.quantita ?? 0);
  if (have < qty) throw new Error(`Colella ha ${have} pezzi: non può venderne ${qty}.`);
  await saveColellaQty(prodotto, have - qty, current?.prezzo);
  const importo = money2(qty * prezzo);
  try {
    const movimento = await withPb(() =>
      pb.collection('colella_movimenti').create({
        prodotto,
        tipo: 'vendita',
        quantita: qty,
        prezzo,
        importo,
        data: input.data || ymdRome(),
        note: input.note || undefined,
        con_fattura: input.con_fattura === true
      })
    );
    return { prodotto, quantitaColella: have - qty, importo, con_fattura: input.con_fattura === true, movimento: movimento.id };
  } catch (err) {
    await saveColellaQty(prodotto, have);
    throw err;
  }
}

function isRecordId(value) {
  return /^[A-Za-z0-9]{1,50}$/.test(String(value || ''));
}

function plainName(value) {
  return String(value || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function formatLotto(n) {
  const pad = n < 1000 ? 3 : String(n).length;
  return `L${String(n).padStart(pad, '0')}`;
}

async function nextLotNumber() {
  let max = 0;
  const rows = await withPb(() =>
    pb.collection('inventory_movements').getFullList({ fields: 'lotto_interno', filter: 'lotto_interno != ""' })
  );
  for (const row of rows) {
    const match = String(row.lotto_interno || '').trim().match(/^L(\d+)$/i);
    if (match) max = Math.max(max, parseInt(match[1], 10));
  }
  return max;
}

async function consumeLots(prodotto, qty) {
  try {
    const lots = await withPb(() =>
      pb.collection('inventory_lots').getFullList({
        filter: `prodotto = "${prodotto}" && quantita > 0`,
        sort: 'created'
      })
    );
    let left = qty;
    for (const lot of lots) {
      if (left <= 0) break;
      const have = Number(lot.quantita) || 0;
      const take = Math.min(have, left);
      await withPb(() => pb.collection('inventory_lots').update(lot.id, { quantita: have - take }));
      left -= take;
    }
  } catch {
    // Giacenza storica senza lotti: lo scarico del prodotto è già stato fatto.
  }
}

async function matchProduct(line, products) {
  const id = String(line?.prodotto || '');
  if (isRecordId(id) && id.length >= 15) {
    const byId = products.find((product) => product.id === id);
    if (byId) return byId;
  }
  const sku = plainName(line?.sku);
  const nome = plainName(line?.nome);
  if (sku) {
    const hits = products.filter((product) => plainName(product.sku) === sku);
    if (hits.length === 1) return hits[0];
    if (hits.length > 1) throw new Error(`SKU ${line.sku} corrisponde a più prodotti.`);
  }
  if (nome) {
    const exact = products.filter((product) => plainName(product.nome) === nome);
    if (exact.length === 1) return exact[0];
    if (exact.length > 1) throw new Error(`Il nome ${line.nome} corrisponde a più prodotti.`);
  }
  return null;
}

async function loadSupplierInvoice(input) {
  const righe = Array.isArray(input?.righe) ? input.righe : [];
  if (!righe.length) throw new Error('La fattura non ha righe.');
  const products = await withPb(() => pb.collection('products').getFullList({ fields: 'id,nome,sku' }));
  const resolved = [];
  const missing = [];
  for (const line of righe) {
    const qty = Math.floor(Number(line?.quantita));
    const prezzo = money2(line?.prezzo_unitario);
    if (qty <= 0 || !Number.isFinite(prezzo) || prezzo <= 0) {
      throw new Error('Ogni riga deve avere quantità e prezzo unitario maggiori di zero.');
    }
    const product = await matchProduct(line, products);
    if (!product) missing.push(line?.sku || line?.nome || line?.prodotto || 'riga senza nome');
    else resolved.push({ product, qty, prezzo, lottoDogana: String(line?.lotto_dogana || '').trim() });
  }
  if (missing.length) {
    throw new Error(`Non ho caricato nulla. Non trovo: ${missing.join(', ')}.`);
  }
  let sequence = await nextLotNumber();
  const dataFattura = /^\d{4}-\d{2}-\d{2}$/.test(String(input?.data || '')) ? String(input.data) : '';
  const meta = {
    fornitore: input?.fornitore ? String(input.fornitore) : undefined,
    numero: input?.numero ? String(input.numero) : undefined,
    data: dataFattura || undefined,
    note: input?.note ? String(input.note) : undefined
  };
  let fattura;
  if (input?.base64) {
    const bytes = Buffer.from(String(input.base64), 'base64');
    if (!bytes.length || bytes.length > 8_000_000) throw new Error('File vuoto o troppo grande');
    const filename = String(input.filename || 'fattura.pdf').replace(/[^\w.\- ]+/g, '_').slice(0, 80);
    const fd = new FormData();
    for (const [key, value] of Object.entries(meta)) if (value) fd.append(key, value);
    fd.append('file', new File([bytes], filename || 'fattura.pdf'));
    fattura = await withPb(() => pb.collection('carichi_fornitore').create(fd));
  } else {
    fattura = await withPb(() => pb.collection('carichi_fornitore').create(meta));
  }
  const lotti = [];
  for (const line of resolved) {
    sequence += 1;
    const lotto = formatLotto(sequence);
    await withPb(() =>
      pb.collection('inventory_movements').create({
        prodotto: line.product.id,
        tipo: 'carico',
        quantita: line.qty,
        causale: `Fattura fornitore${input?.numero ? ` ${input.numero}` : ''}`,
        lotto_interno: lotto,
        lotto_dogana: line.lottoDogana || undefined,
        prezzo_unitario: line.prezzo
      })
    );
    const lot = await withPb(() =>
      pb.collection('inventory_lots').create({
        prodotto: line.product.id,
        lotto_interno: lotto,
        lotto_dogana: line.lottoDogana || undefined,
        quantita: line.qty,
        quantita_iniziale: line.qty,
        prezzo_unitario: line.prezzo,
        numero_documento: input?.numero || undefined,
        fornitore: input?.fornitore || undefined,
        data: dataFattura || ymdRome()
      })
    );
    const inv = await withPb(() => pb.collection('inventory').getFullList({ filter: `prodotto = "${line.product.id}"` }));
    if (inv[0]) {
      await withPb(() =>
        pb.collection('inventory').update(inv[0].id, {
          'giacenza+': line.qty,
          lotto,
          ...(line.lottoDogana ? { lotto_dogana: line.lottoDogana } : {})
        })
      );
    } else {
      await withPb(() =>
        pb.collection('inventory').create({
          prodotto: line.product.id,
          giacenza: line.qty,
          giacenza_minima: 0,
          lotto,
          ...(line.lottoDogana ? { lotto_dogana: line.lottoDogana } : {})
        })
      );
    }
    lotti.push({ lotto: lot.lotto_interno, prodotto: line.product.nome, quantita: line.qty, prezzo: line.prezzo });
  }
  return { fattura: fattura.id, lotti };
}

async function depositoRow(agente, prodotto) {
  try {
    return await withPb(() =>
      pb.collection('deposito_giacenze').getFirstListItem(`agente = "${agente}" && prodotto = "${prodotto}"`)
    );
  } catch (err) {
    if (err?.status === 404) return null;
    throw err;
  }
}

async function saveDepositoQty(agente, prodotto, quantita, prezzo) {
  const current = await depositoRow(agente, prodotto);
  if (current) {
    const data = { quantita };
    if (prezzo != null) data.prezzo = prezzo;
    return withPb(() => pb.collection('deposito_giacenze').update(current.id, data));
  }
  return withPb(() => pb.collection('deposito_giacenze').create({ agente, prodotto, quantita, prezzo: prezzo ?? 0 }));
}

async function createExternalAgent(input) {
  const nome = String(input?.nome || '').trim();
  if (!nome) throw new Error('Serve il nome.');
  const row = await withPb(() =>
    pb.collection('agenti_esterni').create({
      nome,
      citta: input?.citta ? String(input.citta).trim() : undefined,
      note: input?.note ? String(input.note).trim() : undefined,
      tipo: 'esterno',
      attivo: true
    })
  );
  return { id: row.id, nome: row.nome, citta: row.citta, tipo: 'esterno' };
}

async function createForeignAgent(input) {
  const nome = String(input?.nome || '').trim();
  const paese = String(input?.paese || '').trim();
  if (!nome || !paese) throw new Error('Servono nome e paese.');
  const row = await withPb(() =>
    pb.collection('agenti_esterni').create({
      nome,
      paese,
      citta: input?.citta ? String(input.citta).trim() : undefined,
      note: input?.note ? String(input.note).trim() : undefined,
      tipo: 'estero',
      attivo: true
    })
  );
  return { id: row.id, nome: row.nome, paese: row.paese, tipo: 'estero' };
}

async function shipExternalAgent(input) {
  const agente = String(input?.agente || '');
  const prodotto = String(input?.prodotto || '');
  const qty = Math.floor(Number(input?.quantita));
  if (!isRecordId(agente) || !isRecordId(prodotto) || qty <= 0) throw new Error('Servono agente, prodotto e quantità.');
  await withPb(() => pb.collection('agenti_esterni').getOne(agente));
  const invList = await withPb(() => pb.collection('inventory').getFullList({ filter: `prodotto = "${prodotto}"` }));
  const have = Number(invList[0]?.giacenza ?? 0);
  if (have < qty) throw new Error(`In magazzino ci sono ${have} pezzi: non bastano per spedirne ${qty}.`);
  const current = await depositoRow(agente, prodotto);
  const before = Number(current?.quantita ?? 0);
  await saveDepositoQty(agente, prodotto, before + qty);
  try {
    await withPb(() =>
      pb.collection('inventory_movements').create({
        prodotto,
        tipo: 'scarico',
        quantita: qty,
        causale: `Spedizione a agente esterno${input.note ? ` · ${input.note}` : ''}`
      })
    );
    if (invList[0]) await withPb(() => pb.collection('inventory').update(invList[0].id, { 'giacenza-': qty }));
    else await withPb(() => pb.collection('inventory').create({ prodotto, giacenza: -qty, giacenza_minima: 0 }));
    await consumeLots(prodotto, qty);
    const movimento = await withPb(() =>
      pb.collection('deposito_movimenti').create({
        agente,
        prodotto,
        tipo: 'spedizione',
        quantita: qty,
        data: ymdRome(),
        note: input.note || undefined,
        con_fattura: false
      })
    );
    return { agente, prodotto, quantitaAgente: before + qty, movimento: movimento.id };
  } catch (err) {
    await saveDepositoQty(agente, prodotto, before);
    throw err;
  }
}

async function sellExternalAgent(input) {
  const agente = String(input?.agente || '');
  const prodotto = String(input?.prodotto || '');
  const qty = Math.floor(Number(input?.quantita));
  const prezzo = money2(input?.prezzo);
  if (!isRecordId(agente) || !isRecordId(prodotto) || qty <= 0) throw new Error('Servono agente, prodotto e quantità.');
  if (!Number.isFinite(prezzo) || prezzo < 0) throw new Error('Prezzo non valido.');
  const current = await depositoRow(agente, prodotto);
  const have = Number(current?.quantita ?? 0);
  if (have < qty) throw new Error(`Questo agente ha ${have} pezzi: non può venderne ${qty}.`);
  await saveDepositoQty(agente, prodotto, have - qty, current?.prezzo);
  try {
    const movimento = await withPb(() =>
      pb.collection('deposito_movimenti').create({
        agente,
        prodotto,
        tipo: 'vendita',
        quantita: qty,
        prezzo,
        importo: money2(qty * prezzo),
        data: input.data || ymdRome(),
        note: input.note || undefined,
        con_fattura: input.con_fattura === true
      })
    );
    return { agente, prodotto, quantitaAgente: have - qty, importo: money2(qty * prezzo), movimento: movimento.id };
  } catch (err) {
    await saveDepositoQty(agente, prodotto, have);
    throw err;
  }
}

async function priceExternalAgent(input) {
  const agente = String(input?.agente || '');
  const prodotto = String(input?.prodotto || '');
  const prezzo = money2(input?.prezzo);
  if (!isRecordId(agente) || !isRecordId(prodotto) || !Number.isFinite(prezzo) || prezzo < 0) throw new Error('Prezzo non valido.');
  const current = await depositoRow(agente, prodotto);
  const row = await saveDepositoQty(agente, prodotto, Number(current?.quantita ?? 0), prezzo);
  return { agente, prodotto, prezzo: Number(row.prezzo), quantita: Number(row.quantita) };
}

async function priceColella(input) {
  const prodotto = String(input?.prodotto || '');
  const prezzo = money2(input?.prezzo);
  if (!/^[A-Za-z0-9]{1,50}$/.test(prodotto) || !Number.isFinite(prezzo) || prezzo < 0) throw new Error('Prezzo non valido.');
  const current = await colellaRow(prodotto);
  const row = await saveColellaQty(prodotto, Number(current?.quantita ?? 0), prezzo);
  return { prodotto, prezzo: Number(row.prezzo), quantita: Number(row.quantita) };
}

async function listOrderFiles(ordine) {
  if (!/^[A-Za-z0-9]{1,50}$/.test(ordine || '')) throw new Error('Id ordine non valido');
  const res = await withPb(() =>
    pb.collection('order_files').getList(1, 50, { filter: `ordine = "${ordine}"`, sort: '-created' })
  );
  return {
    totalItems: res.totalItems,
    items: res.items.map((row) => ({ id: row.id, tipo: row.tipo, nota: row.nota, file: row.file, created: row.created }))
  };
}

async function readOrderFile(id) {
  if (!/^[A-Za-z0-9]{1,50}$/.test(id || '')) throw new Error('Id non valido');
  const row = await withPb(() => pb.collection('order_files').getOne(id));
  if (!row.file) throw new Error('Questo allegato non ha un file');
  const url = pb.files.getUrl ? pb.files.getUrl(row, row.file) : pb.files.getURL(row, row.file);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`File non leggibile (${res.status})`);
  const bytes = Buffer.from(await res.arrayBuffer());
  if (bytes.length > 900_000) {
    return { id: row.id, tipo: row.tipo, file: row.file, bytes: bytes.length, troppoGrande: true };
  }
  return { id: row.id, tipo: row.tipo, nota: row.nota, file: row.file, bytes: bytes.length, base64: bytes.toString('base64') };
}

async function attachOrderFile(input) {
  const ordine = String(input?.ordine || '');
  const tipo = String(input?.tipo || '');
  const filename = String(input?.filename || 'documento.pdf').replace(/[^\w.\- ]+/g, '_').slice(0, 80);
  if (!/^[A-Za-z0-9]{1,50}$/.test(ordine)) throw new Error('Id ordine non valido');
  if (!ORDER_FILE_TIPI.has(tipo)) throw new Error('tipo deve essere proforma, fattura, ricevuta o altro');
  const bytes = Buffer.from(String(input?.base64 || ''), 'base64');
  if (!bytes.length || bytes.length > 8_000_000) throw new Error('File vuoto o troppo grande');
  const fd = new FormData();
  fd.append('ordine', ordine);
  fd.append('tipo', tipo);
  if (input?.nota) fd.append('nota', String(input.nota));
  fd.append('file', new File([bytes], filename || 'documento.pdf'));
  const row = await withPb(() => pb.collection('order_files').create(fd));
  return { id: row.id, ordine, tipo, file: row.file };
}

async function assertFatturaConsentita(data) {
  if (!data?.ordine) return;
  const order = await withPb(() => pb.collection('orders').getOne(String(data.ordine)));
  if (order.con_fattura === false) {
    throw new Error('Questo ordine è senza fattura: non si emette né proforma né fattura.');
  }
}

async function callTool(name, args) {
  const a = args || {};
  try {
    if (Object.hasOwn(FLOW_HANDLERS, name)) return ok(await FLOW_HANDLERS[name](a));
    if (name === 'list_collections') {
      const list = await collections();
      return ok(list.map((c) => ({ name: c.name, type: c.type, fields: fieldSummary(c) })));
    }
    if (name === 'list_records') {
      await assertCollection(a.collection);
      const perPage = Math.min(Math.max(Number(a.perPage) || 20, 1), 50);
      const page = Math.max(Number(a.page) || 1, 1);
      const query = { sort: a.sort || '-created' };
      if (a.filter) query.filter = a.filter;
      if (a.expand) query.expand = a.expand;
      const res = await withPb(() => pb.collection(a.collection).getList(page, perPage, query));
      return ok({ page: res.page, perPage: res.perPage, totalItems: res.totalItems, totalPages: res.totalPages, items: res.items });
    }
    if (name === 'get_record') {
      await assertCollection(a.collection);
      if (!/^[A-Za-z0-9]{1,50}$/.test(a.id || '')) throw new Error('Id non valido');
      const row = await withPb(() =>
        a.expand
          ? pb.collection(a.collection).getOne(a.id, { expand: a.expand })
          : pb.collection(a.collection).getOne(a.id)
      );
      return ok(row);
    }
    if (name === 'create_user') return ok(await createUser(a));
    if (name === 'create_record') {
      await assertCollection(a.collection);
      if (!a.data || typeof a.data !== 'object' || Array.isArray(a.data)) throw new Error('data deve essere un oggetto');
      if (a.collection === 'users') return ok(await createUser(a.data));
      const rifiuto = await flows.guardia('create', a.collection, a.data);
      if (rifiuto) throw new Error(rifiuto);
      if (a.collection === 'invoices') {
        if (a.data.tipo == null) a.data.tipo = 'proforma';
        assertNoFatturaCliente(a.data);
        await assertFatturaConsentita(a.data);
      }
      if (a.collection === 'colella_movimenti') {
        throw new Error('Usa spedisci_a_colella o registra_vendita_colella, così la giacenza resta allineata.');
      }
      if (a.collection === 'colella_giacenze' && Object.prototype.hasOwnProperty.call(a.data, 'quantita')) {
        throw new Error('La quantità di Colella cambia solo con una spedizione o una vendita.');
      }
      if (a.collection === 'deposito_movimenti') {
        throw new Error('Usa spedisci_ad_agente o registra_vendita_agente, così la giacenza resta allineata.');
      }
      if (a.collection === 'deposito_giacenze' && Object.prototype.hasOwnProperty.call(a.data, 'quantita')) {
        throw new Error('La quantità di un agente esterno cambia solo con una spedizione o una vendita.');
      }
      if (a.collection === 'crm_contatti') {
        if (a.data.stato == null) a.data.stato = 'da_contattare';
        prepareCrmWrite(a.data, null);
        const acquire = a.data.stato === 'acquisito';
        if (acquire) a.data.stato = 'da_contattare';
        const row = await withPb(() => pb.collection(a.collection).create(a.data));
        if (acquire) return ok(await acquireCrm(row.id));
        return ok(row);
      }
      const row = await withPb(() => pb.collection(a.collection).create(a.data));
      if (a.collection === 'order_items') await flows.ricalcolaOrdine(row.ordine);
      return ok(row);
    }
    if (name === 'update_record') {
      await assertCollection(a.collection);
      if (!/^[A-Za-z0-9]{1,50}$/.test(a.id || '')) throw new Error('Id non valido');
      if (!a.data || typeof a.data !== 'object' || Array.isArray(a.data)) throw new Error('data deve essere un oggetto');
      if (a.collection === 'orders' && a.data.stato_pagamento != null && !['da_incassare', 'parziale', 'pagato'].includes(a.data.stato_pagamento)) {
        throw new Error('stato_pagamento deve essere da_incassare, parziale o pagato');
      }
      if (a.collection === 'orders' && Object.prototype.hasOwnProperty.call(a.data, 'con_fattura')) {
        const current = await withPb(() => pb.collection('orders').getOne(a.id));
        if (current.stato && current.stato !== 'bozza' && Boolean(current.con_fattura) !== Boolean(a.data.con_fattura)) {
          throw new Error('con_fattura si può cambiare solo mentre l’ordine è in bozza');
        }
      }
      if (a.collection === 'invoices') {
        assertNoFatturaCliente(a.data);
        if (a.data.ordine) await assertFatturaConsentita(a.data);
      }
      const rifiuto = await flows.guardia('update', a.collection, a.data, a.id);
      if (rifiuto) throw new Error(rifiuto);
      if (a.collection === 'colella_movimenti') {
        throw new Error('Usa spedisci_a_colella o registra_vendita_colella, così la giacenza resta allineata.');
      }
      if (a.collection === 'colella_giacenze' && Object.prototype.hasOwnProperty.call(a.data, 'quantita')) {
        throw new Error('La quantità di Colella cambia solo con una spedizione o una vendita.');
      }
      if (a.collection === 'deposito_movimenti') {
        throw new Error('Usa spedisci_ad_agente o registra_vendita_agente, così la giacenza resta allineata.');
      }
      if (a.collection === 'deposito_giacenze' && Object.prototype.hasOwnProperty.call(a.data, 'quantita')) {
        throw new Error('La quantità di un agente esterno cambia solo con una spedizione o una vendita.');
      }
      if (a.collection === 'crm_contatti') {
        const current = await withPb(() => pb.collection('crm_contatti').getOne(a.id));
        prepareCrmWrite(a.data, current);
        const acquire = a.data.stato === 'acquisito';
        if (acquire) {
          delete a.data.stato;
          delete a.data.cliente;
        }
        if (Object.keys(a.data).length) {
          await withPb(() => pb.collection('crm_contatti').update(a.id, a.data));
        }
        if (acquire) return ok(await acquireCrm(a.id));
        const row = await withPb(() => pb.collection('crm_contatti').getOne(a.id));
        return ok(row);
      }
      const row = await withPb(() => pb.collection(a.collection).update(a.id, a.data));
      if (a.collection === 'order_items') await flows.ricalcolaOrdine(row.ordine);
      return ok(row);
    }
    if (name === 'list_order_files') return ok(await listOrderFiles(a.ordine));
    if (name === 'get_order_file') {
      const file = await readOrderFile(a.id);
      const text = JSON.stringify(file);
      return { content: [{ type: 'text', text }], isError: false };
    }
    if (name === 'attach_order_file') return ok(await attachOrderFile(a));
    if (name === 'spedisci_a_colella') return ok(await shipColella(a));
    if (name === 'registra_vendita_colella') return ok(await sellColella(a));
    if (name === 'imposta_prezzo_colella') return ok(await priceColella(a));
    if (name === 'carica_fattura_fornitore') return ok(await loadSupplierInvoice(a));
    if (name === 'crea_agente_esterno') return ok(await createExternalAgent(a));
    if (name === 'crea_agente_estero') return ok(await createForeignAgent(a));
    if (name === 'spedisci_ad_agente') return ok(await shipExternalAgent(a));
    if (name === 'registra_vendita_agente') return ok(await sellExternalAgent(a));
    if (name === 'imposta_prezzo_agente') return ok(await priceExternalAgent(a));
    if (name === 'delete_record') {
      await assertCollection(a.collection);
      if (a.confirm !== 'DELETE') throw new Error('Per eliminare, confirm deve essere esattamente DELETE');
      if (!/^[A-Za-z0-9]{1,50}$/.test(a.id || '')) throw new Error('Id non valido');
      const rifiuto = await flows.guardia('delete', a.collection, null, a.id);
      if (rifiuto) throw new Error(rifiuto);
      const riga = a.collection === 'order_items' ? await withPb(() => pb.collection('order_items').getOne(a.id)) : null;
      if (a.collection === 'orders') {
        const righe = await withPb(() => pb.collection('order_items').getFullList({ filter: `ordine = "${a.id}"` }));
        for (const r of righe) await withPb(() => pb.collection('order_items').delete(r.id));
      }
      await withPb(() => pb.collection(a.collection).delete(a.id));
      if (riga) await flows.ricalcolaOrdine(riga.ordine);
      return ok({ deleted: true, collection: a.collection, id: a.id });
    }
    return fail(`Tool sconosciuto: ${name}`);
  } catch (err) {
    if (err instanceof Chiarimento) {
      return fail(`NON SCRITTO. ${err.message}${err.candidati?.length ? `\n${clip(err.candidati)}` : ''}`);
    }
    console.error('tool', name, err?.status || '', err?.message || err);
    return fail(pbError(err));
  }
}

function ok(data) {
  return { content: [{ type: 'text', text: clip(data) }], isError: false };
}
function fail(message) {
  return { content: [{ type: 'text', text: message }], isError: true };
}

function rpcResult(id, result) {
  return { jsonrpc: '2.0', id, result };
}
function rpcError(id, code, message) {
  return { jsonrpc: '2.0', id, error: { code, message } };
}

async function handleRpc(msg) {
  const { id, method, params } = msg || {};
  if (!method) return rpcError(id ?? null, -32600, 'Richiesta non valida');
  if (method.startsWith('notifications/')) return null;
  if (method === 'initialize') {
    const requested = params?.protocolVersion;
    const protocolVersion = PROTOCOL_VERSIONS.includes(requested) ? requested : PROTOCOL_VERSIONS[0];
    return rpcResult(id, {
      protocolVersion,
      capabilities: { tools: { listChanged: false } },
      serverInfo: { name: 'spirito-alchemico-erp', version: '2.0.0' },
      instructions: INSTRUCTIONS
    });
  }
  if (method === 'ping') return rpcResult(id, {});
  if (method === 'tools/list') {
    return rpcResult(id, {
      tools: tools.map((t) => ({
        name: t.name,
        description: t.description,
        inputSchema: t.inputSchema,
        annotations: { readOnlyHint: t.readOnly, destructiveHint: t.name === 'delete_record' }
      }))
    });
  }
  if (method === 'tools/call') {
    const result = await callTool(params?.name, params?.arguments || {});
    return rpcResult(id, result);
  }
  return rpcError(id ?? null, -32601, `Metodo non gestito: ${method}`);
}

// Il limite copre un PDF allegato in base64 (nginx ne accetta fino a 10 MB).
function readBody(req, limit = 11_000_000) {
  return new Promise((resolveBody, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new Error('Payload troppo grande'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolveBody(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function parseForm(text) {
  const out = {};
  for (const [k, v] of new URLSearchParams(text)) out[k] = v;
  return out;
}

function sendJson(res, status, data, extra = {}) {
  const body = JSON.stringify(data);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extra });
  res.end(body);
}

function sendHtml(res, status, html) {
  res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(html);
}

function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/"/g, '&quot;');
}

function unauthorized(res) {
  const metadata = `${PUBLIC_URL}/.well-known/oauth-protected-resource`;
  res.writeHead(401, {
    'WWW-Authenticate': `Bearer realm="spirito-alchemico", resource_metadata="${metadata}"`,
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(JSON.stringify({ error: 'invalid_token' }));
}

function consentPage({ query, error }) {
  const fields = ['client_id', 'redirect_uri', 'state', 'code_challenge', 'code_challenge_method', 'resource']
    .map((k) => `<input type="hidden" name="${k}" value="${esc(query[k] || '')}">`)
    .join('');
  return `<!doctype html>
<html lang="it"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Collega l’ERP</title>
<style>
  body{margin:0;min-height:100vh;display:grid;place-items:center;background:#F4F3F0;font-family:Georgia,serif;color:#1A1A1A}
  form{width:min(420px,92vw);background:#fff;border-radius:24px;padding:28px;box-shadow:0 1px 3px rgba(0,0,0,.06)}
  h1{font-size:1.4rem;margin:0 0 8px}
  p{color:#4b5563;font-size:.95rem;line-height:1.4}
  input[type=password]{width:100%;box-sizing:border-box;margin:12px 0 16px;padding:12px 14px;border-radius:14px;border:1px solid rgba(0,0,0,.12);font-size:1rem}
  button{width:100%;border:0;border-radius:14px;background:#1A1A1A;color:#fff;padding:12px;font-size:1rem;cursor:pointer}
  .err{color:#9f1239;font-size:.9rem}
</style></head><body>
<form method="post" action="/authorize">
  <h1>Spirito Alchemico</h1>
  <p>Claude o ChatGPT chiede l’accesso in lettura, modifica ed eliminazione sull’ERP online. Inserisci la chiave che ti è stata data.</p>
  ${error ? `<p class="err">${esc(error)}</p>` : ''}
  <label for="key">Chiave di accesso</label>
  <input id="key" name="key" type="password" autocomplete="current-password" required>
  ${fields}
  <button type="submit">Autorizza</button>
</form></body></html>`;
}

function metadata() {
  return {
    issuer: PUBLIC_URL,
    authorization_endpoint: `${PUBLIC_URL}/authorize`,
    token_endpoint: `${PUBLIC_URL}/token`,
    registration_endpoint: `${PUBLIC_URL}/register`,
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none', 'client_secret_post'],
    scopes_supported: ['erp']
  };
}

async function handleToken(body) {
  const grant = body.grant_type;
  if (grant === 'authorization_code') {
    const code = verify(body.code || '');
    if (!code || code.typ !== 'code') return { status: 400, body: { error: 'invalid_grant' } };
    if (code.client_id !== body.client_id) return { status: 400, body: { error: 'invalid_client' } };
    if (code.redirect_uri !== body.redirect_uri) return { status: 400, body: { error: 'invalid_grant' } };
    if (!body.code_verifier || !pkce(body.code_verifier, code.challenge)) {
      return { status: 400, body: { error: 'invalid_grant' } };
    }
    const now = Math.floor(Date.now() / 1000);
    return {
      status: 200,
      body: {
        access_token: sign({ typ: 'access', exp: now + 60 * 60 * 12 }),
        refresh_token: sign({ typ: 'refresh', client_id: code.client_id, exp: now + 60 * 60 * 24 * 30 }),
        token_type: 'Bearer',
        expires_in: 60 * 60 * 12,
        scope: 'erp'
      }
    };
  }
  if (grant === 'refresh_token') {
    const refresh = verify(body.refresh_token || '');
    if (!refresh || refresh.typ !== 'refresh') return { status: 400, body: { error: 'invalid_grant' } };
    const now = Math.floor(Date.now() / 1000);
    return {
      status: 200,
      body: {
        access_token: sign({ typ: 'access', exp: now + 60 * 60 * 12 }),
        refresh_token: sign({ typ: 'refresh', client_id: refresh.client_id, exp: now + 60 * 60 * 24 * 30 }),
        token_type: 'Bearer',
        expires_in: 60 * 60 * 12,
        scope: 'erp'
      }
    };
  }
  return { status: 400, body: { error: 'unsupported_grant_type' } };
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', PUBLIC_URL);
    const path = url.pathname;

    if (req.method === 'GET' && (path === '/' || path === '/health')) {
      sendJson(res, 200, { ok: true, service: 'spirito-alchemico-mcp', mcp: MCP_URL });
      return;
    }
    if (req.method === 'GET' && (path === '/.well-known/oauth-protected-resource' || path === '/.well-known/oauth-protected-resource/mcp')) {
      sendJson(res, 200, {
        resource: MCP_URL,
        authorization_servers: [PUBLIC_URL],
        bearer_methods_supported: ['header'],
        scopes_supported: ['erp']
      });
      return;
    }
    if (req.method === 'GET' && (path === '/.well-known/oauth-authorization-server' || path === '/.well-known/openid-configuration')) {
      sendJson(res, 200, metadata());
      return;
    }
    if (req.method === 'POST' && path === '/register') {
      const raw = await readBody(req);
      const body = raw ? JSON.parse(raw) : {};
      const redirects = Array.isArray(body.redirect_uris) ? body.redirect_uris.filter(redirectHostOk) : [];
      if (!redirects.length) {
        sendJson(res, 400, { error: 'invalid_redirect_uri' });
        return;
      }
      const clientId = sign({ typ: 'client', redirect_uris: redirects, name: String(body.client_name || 'client').slice(0, 80) });
      sendJson(res, 201, {
        client_id: clientId,
        client_id_issued_at: Math.floor(Date.now() / 1000),
        redirect_uris: redirects,
        token_endpoint_auth_method: 'none',
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        client_name: body.client_name || 'client'
      });
      return;
    }
    if (path === '/authorize' && (req.method === 'GET' || req.method === 'POST')) {
      const query = Object.fromEntries(url.searchParams);
      let posted = {};
      if (req.method === 'POST') posted = parseForm(await readBody(req));
      const q = { ...query, ...posted };
      const client = verify(q.client_id || '');
      if (!client || client.typ !== 'client' || !client.redirect_uris?.includes(q.redirect_uri) || !redirectHostOk(q.redirect_uri)) {
        sendHtml(res, 400, '<p>Client OAuth non valido.</p>');
        return;
      }
      if (q.code_challenge_method !== 'S256' || !q.code_challenge) {
        sendHtml(res, 400, '<p>Serve PKCE S256.</p>');
        return;
      }
      if (req.method === 'GET' || !posted.key) {
        sendHtml(res, 200, consentPage({ query: q, error: '' }));
        return;
      }
      if (!safeEqual(posted.key, SECRET)) {
        sendHtml(res, 401, consentPage({ query: q, error: 'Chiave non valida.' }));
        return;
      }
      const code = sign({
        typ: 'code',
        client_id: q.client_id,
        redirect_uri: q.redirect_uri,
        challenge: q.code_challenge,
        exp: Math.floor(Date.now() / 1000) + 300
      });
      const back = new URL(q.redirect_uri);
      back.searchParams.set('code', code);
      if (q.state) back.searchParams.set('state', q.state);
      res.writeHead(302, { Location: back.toString(), 'Cache-Control': 'no-store' });
      res.end();
      return;
    }
    if (req.method === 'POST' && path === '/token') {
      const raw = await readBody(req);
      const type = req.headers['content-type'] || '';
      const body = type.includes('application/json') ? JSON.parse(raw || '{}') : parseForm(raw);
      const out = await handleToken(body);
      sendJson(res, out.status, out.body);
      return;
    }
    if (path === '/mcp') {
      if (req.method === 'GET' || req.method === 'DELETE') {
        res.writeHead(405, { Allow: 'POST' });
        res.end();
        return;
      }
      if (req.method !== 'POST') {
        res.writeHead(405, { Allow: 'POST' });
        res.end();
        return;
      }
      if (!authorized(req)) {
        unauthorized(res);
        return;
      }
      const raw = await readBody(req);
      let msg;
      try {
        msg = JSON.parse(raw || '{}');
      } catch {
        sendJson(res, 400, rpcError(null, -32700, 'JSON non valido'));
        return;
      }
      const result = await handleRpc(msg);
      if (!result) {
        res.writeHead(202);
        res.end();
        return;
      }
      const accept = req.headers.accept || '';
      if (accept.includes('text/event-stream')) {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-cache',
          Connection: 'keep-alive'
        });
        res.end(`event: message\ndata: ${JSON.stringify(result)}\n\n`);
        return;
      }
      sendJson(res, 200, result);
      return;
    }
    sendJson(res, 404, { error: 'not_found' });
  } catch (err) {
    console.error(err?.message || err);
    if (!res.headersSent) sendJson(res, 500, { error: 'server_error' });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`MCP in ascolto su ${HOST}:${PORT} → ${MCP_URL}`);
  avviaSito();
});

/** Ordini del sito: parte solo se sono impostati il file delle chiavi e la data di partenza. */
function avviaSito() {
  const file = process.env.SITO_ENV_FILE;
  const dal = process.env.SITO_DAL;
  if (!file || !dal) return;
  try {
    if (Number.isNaN(Date.parse(dal))) throw new Error('SITO_DAL non è una data');
    const giro = createShopSync({ pb, withPb, flows, ymdRome, chiavi: chiaviSito(file), dal });
    setInterval(giro, 2 * 60_000).unref();
    setTimeout(giro, 5_000).unref();
    console.log(`Ordini del sito: importo quelli creati dal ${dal}`);
  } catch (err) {
    console.error('Ordini del sito non attivi:', err.message);
  }
}

/**
 * Sync schema PocketBase via Admin API (superuser).
 *
 * Uso:
 *   node scripts/sync-pocketbase-schema.mjs
 *   node scripts/sync-pocketbase-schema.mjs --dry-run
 *
 * Richiede .env.local (o env di processo):
 *   POCKETBASE_URL
 *   POCKETBASE_ADMIN_EMAIL
 *   POCKETBASE_ADMIN_PASSWORD
 *
 * Idempotente: crea collection mancanti e aggiunge solo campi assenti.
 * Non elimina campi esistenti.
 */
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import PocketBase from 'pocketbase';

const DRY_RUN = process.argv.includes('--dry-run');

function loadEnvFile(filePath) {
  if (!existsSync(filePath)) return;
  for (const line of readFileSync(filePath, 'utf8').split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#') || !trimmed.includes('=')) continue;
    const i = trimmed.indexOf('=');
    const key = trimmed.slice(0, i).trim();
    const value = trimmed.slice(i + 1).trim();
    if (!(key in process.env)) process.env[key] = value;
  }
}

loadEnvFile(resolve(process.cwd(), '.env.local'));
loadEnvFile(resolve(process.cwd(), '.env'));

const PB_URL = process.env.POCKETBASE_URL || process.env.PUBLIC_POCKETBASE_URL || '';
const PB_EMAIL = process.env.POCKETBASE_ADMIN_EMAIL || '';
const PB_PASSWORD = process.env.POCKETBASE_ADMIN_PASSWORD || '';

if (!PB_URL || !PB_EMAIL || !PB_PASSWORD) {
  console.error('Mancano POCKETBASE_URL / POCKETBASE_ADMIN_EMAIL / POCKETBASE_ADMIN_PASSWORD');
  process.exit(1);
}

const ADMIN_RULE =
  '@request.auth.id != "" && (@request.auth.role = "admin" || @request.auth.ruolo = "admin")';
const AUTH_OWN = '@request.auth.id != "" && utente = @request.auth.id';
const AUTHED = '@request.auth.id != ""';

/** @typedef {{ name: string, type: string, required?: boolean, [k: string]: unknown }} FieldDef */
/** @typedef {{
 *   name: string,
 *   type?: 'base' | 'auth' | 'view',
 *   listRule?: string | null,
 *   viewRule?: string | null,
 *   createRule?: string | null,
 *   updateRule?: string | null,
 *   deleteRule?: string | null,
 *   fields: FieldDef[],
 * }} CollectionDef */

/** @type {CollectionDef[]} */
const SCHEMA = [
  {
    name: 'orders',
    fields: [
      { name: 'totale_imponibile', type: 'number', required: false },
      { name: 'iva', type: 'number', required: false },
      { name: 'iva_percentuale', type: 'number', required: false },
      {
        name: 'stato_pagamento',
        type: 'select',
        required: false,
        maxSelect: 1,
        values: ['da_incassare', 'parziale', 'pagato']
      }
    ]
  },
  {
    name: 'invoices',
    fields: [{ name: 'iva', type: 'number', required: false }]
  },
  {
    name: 'agent_commissions',
    fields: [{ name: 'totale_ordine', type: 'number', required: false }]
  },
  {
    name: 'ai_chat_sessions',
    listRule: AUTH_OWN,
    viewRule: AUTH_OWN,
    createRule: AUTH_OWN,
    updateRule: AUTH_OWN,
    deleteRule: AUTH_OWN,
    fields: [
      {
        name: 'utente',
        type: 'relation',
        required: true,
        collectionId: '_pb_users_auth_',
        maxSelect: 1,
        cascadeDelete: true
      },
      { name: 'titolo', type: 'text', required: true },
      { name: 'messaggi', type: 'json', required: true }
    ]
  },
  {
    name: 'admin_tasks',
    listRule: ADMIN_RULE,
    viewRule: ADMIN_RULE,
    createRule: ADMIN_RULE,
    updateRule: ADMIN_RULE,
    deleteRule: ADMIN_RULE,
    fields: [
      { name: 'titolo', type: 'text', required: true },
      { name: 'descrizione', type: 'editor', required: false },
      {
        name: 'stato',
        type: 'select',
        required: true,
        maxSelect: 1,
        values: ['backlog', 'da_fare', 'in_corso', 'in_revisione', 'completato', 'annullato']
      },
      {
        name: 'priorita',
        type: 'select',
        required: true,
        maxSelect: 1,
        values: ['bassa', 'media', 'alta', 'critica']
      },
      {
        name: 'assegnatario',
        type: 'relation',
        required: false,
        collectionId: '_pb_users_auth_',
        maxSelect: 1,
        cascadeDelete: false
      },
      {
        name: 'creato_da',
        type: 'relation',
        required: false,
        collectionId: '_pb_users_auth_',
        maxSelect: 1,
        cascadeDelete: false
      },
      { name: 'scadenza', type: 'date', required: false },
      { name: 'inizio', type: 'date', required: false },
      { name: 'etichette', type: 'json', required: false },
      { name: 'ordine_colonna', type: 'number', required: false }
      // parent (self-relation) aggiunto al secondo passaggio
    ]
  },
  {
    name: 'task_attachments',
    listRule: ADMIN_RULE,
    viewRule: ADMIN_RULE,
    createRule: ADMIN_RULE,
    updateRule: ADMIN_RULE,
    deleteRule: ADMIN_RULE,
    fields: [
      // task relation risolto dopo create di admin_tasks
      { name: 'file', type: 'file', required: true, maxSelect: 1, maxSize: 52428800, mimeTypes: [] },
      {
        name: 'caricato_da',
        type: 'relation',
        required: false,
        collectionId: '_pb_users_auth_',
        maxSelect: 1,
        cascadeDelete: false
      }
    ]
  },
  {
    name: 'note_folders',
    listRule: ADMIN_RULE,
    viewRule: ADMIN_RULE,
    createRule: ADMIN_RULE,
    updateRule: ADMIN_RULE,
    deleteRule: ADMIN_RULE,
    fields: [
      { name: 'nome', type: 'text', required: true },
      { name: 'posizione', type: 'number', required: false }
      // genitore self-relation al secondo passaggio
    ]
  },
  {
    name: 'admin_notes',
    listRule: ADMIN_RULE,
    viewRule: ADMIN_RULE,
    createRule: ADMIN_RULE,
    updateRule: ADMIN_RULE,
    deleteRule: ADMIN_RULE,
    fields: [
      { name: 'titolo', type: 'text', required: true },
      { name: 'corpo', type: 'editor', required: false },
      {
        name: 'autore',
        type: 'relation',
        required: false,
        collectionId: '_pb_users_auth_',
        maxSelect: 1,
        cascadeDelete: false
      },
      { name: 'posizione', type: 'number', required: false }
      // cartella → note_folders al secondo passaggio
    ]
  }
];

function fieldExists(fields, name) {
  return (fields || []).some((f) => f.name === name);
}

function newFieldPayload(def) {
  const { name, type, required = false, ...rest } = def;
  return { name, type, required, ...rest };
}

async function authAdmin(pb) {
  try {
    await pb.collection('_superusers').authWithPassword(PB_EMAIL, PB_PASSWORD);
    return '_superusers';
  } catch {
    await pb.admins.authWithPassword(PB_EMAIL, PB_PASSWORD);
    return 'admins';
  }
}

async function ensureCollection(pb, def, existingByName) {
  let col = existingByName.get(def.name);
  if (!col) {
    console.log(`CREATE collection ${def.name}`);
    if (DRY_RUN) return null;
    col = await pb.collections.create({
      name: def.name,
      type: def.type || 'base',
      listRule: def.listRule ?? null,
      viewRule: def.viewRule ?? null,
      createRule: def.createRule ?? null,
      updateRule: def.updateRule ?? null,
      deleteRule: def.deleteRule ?? null,
      fields: def.fields.map(newFieldPayload)
    });
    existingByName.set(def.name, col);
    return col;
  }

  const missing = def.fields.filter((f) => !fieldExists(col.fields, f.name));
  const rulePatch = {};
  for (const key of ['listRule', 'viewRule', 'createRule', 'updateRule', 'deleteRule']) {
    if (def[key] !== undefined && col[key] !== def[key]) {
      // Non sovrascrivere regole già settate se diverse: solo se vuote/null
      if (col[key] == null || col[key] === '') rulePatch[key] = def[key];
    }
  }

  if (missing.length === 0 && Object.keys(rulePatch).length === 0) {
    console.log(`OK      ${def.name}`);
    return col;
  }

  if (missing.length) {
    console.log(`UPDATE  ${def.name}: + ${missing.map((f) => f.name).join(', ')}`);
  }
  if (Object.keys(rulePatch).length) {
    console.log(`RULES   ${def.name}: ${Object.keys(rulePatch).join(', ')}`);
  }

  if (DRY_RUN) return col;

  col = await pb.collections.update(col.id, {
    ...rulePatch,
    fields: [...(col.fields || []), ...missing.map(newFieldPayload)]
  });
  existingByName.set(def.name, col);
  return col;
}

async function ensureRelation(pb, existingByName, collectionName, fieldDef) {
  const col = existingByName.get(collectionName);
  if (!col) return;
  if (fieldExists(col.fields, fieldDef.name)) return;
  console.log(`UPDATE  ${collectionName}: + ${fieldDef.name} (relation)`);
  if (DRY_RUN) return;
  const updated = await pb.collections.update(col.id, {
    fields: [...(col.fields || []), newFieldPayload(fieldDef)]
  });
  existingByName.set(collectionName, updated);
}

const CRM_SCALAR_FIELDS = [
  { name: 'nome', type: 'text', required: false },
  { name: 'ragione_sociale', type: 'text', required: false },
  {
    name: 'tipo',
    type: 'select',
    required: true,
    maxSelect: 1,
    values: ['ristorante', 'contatto', 'agente', 'distributore', 'sommelier', 'persona_di_spicco']
  },
  {
    name: 'stato',
    type: 'select',
    required: true,
    maxSelect: 1,
    values: ['da_contattare', 'da_chiamare', 'contattato', 'in_trattativa', 'acquisito', 'non_interessato']
  },
  { name: 'partita_iva', type: 'text', required: false },
  { name: 'codice_fiscale', type: 'text', required: false },
  { name: 'codice_sdi', type: 'text', required: false },
  { name: 'pec', type: 'text', required: false },
  { name: 'indirizzo', type: 'text', required: false },
  { name: 'citta', type: 'text', required: false },
  { name: 'provincia', type: 'text', required: false },
  { name: 'cap', type: 'text', required: false },
  { name: 'telefono', type: 'text', required: false },
  { name: 'email', type: 'text', required: false },
  { name: 'referente', type: 'text', required: false },
  { name: 'note', type: 'text', required: false },
  {
    name: 'fonte',
    type: 'select',
    required: false,
    maxSelect: 1,
    values: ['fiera', 'referral', 'sito', 'telefono', 'visita', 'social', 'altro']
  },
  { name: 'fonte_dettaglio', type: 'text', required: false },
  // Senza questi campi di sistema, sort=-created risponde 400.
  { name: 'created', type: 'autodate', onCreate: true, onUpdate: false },
  { name: 'updated', type: 'autodate', onCreate: true, onUpdate: true }
];

const CRM_LIST_RULE =
  '@request.auth.id != "" && (@request.auth.ruolo = "admin" || (@request.auth.ruolo = "agente" && agente = @request.auth.id))';
const CRM_CREATE_RULE =
  '@request.auth.id != "" && (@request.auth.ruolo = "admin" || (@request.auth.ruolo = "agente" && @request.body.agente = @request.auth.id))';
const CRM_UPDATE_RULE =
  '@request.auth.id != "" && (@request.auth.ruolo = "admin" || (@request.auth.ruolo = "agente" && agente = @request.auth.id && (@request.body.agente:isset = false || @request.body.agente = @request.auth.id)))';

const CRM_RULES = {
  listRule: CRM_LIST_RULE,
  viewRule: CRM_LIST_RULE,
  createRule: CRM_CREATE_RULE,
  updateRule: CRM_UPDATE_RULE,
  deleteRule: CRM_LIST_RULE
};

function rulesNeedCrmLock(col) {
  return ['listRule', 'viewRule', 'createRule', 'updateRule', 'deleteRule'].some((key) => {
    const value = col?.[key];
    return value == null || value === '' || value === AUTHED;
  });
}

/** Campi anagrafici usati dal passaggio CRM → cliente. Non crea la collection se manca. */
async function ensureClientHandoffFields(pb, existingByName) {
  const col = existingByName.get('clients');
  if (!col) {
    console.log('SKIP    clients: collection assente, campi handoff non aggiunti');
    return;
  }
  const extra = [
    { name: 'codice_fiscale', type: 'text', required: false },
    { name: 'referente', type: 'text', required: false }
  ];
  const missing = extra.filter((f) => !fieldExists(col.fields, f.name));
  if (!missing.length) {
    console.log('OK      clients (handoff)');
    return;
  }
  console.log(`UPDATE  clients: + ${missing.map((f) => f.name).join(', ')}`);
  if (DRY_RUN) return;
  const updated = await pb.collections.update(col.id, {
    fields: [...(col.fields || []), ...missing.map(newFieldPayload)]
  });
  existingByName.set('clients', updated);
}

/** Prospect a monte dei clienti. Regole come `clients`: admin, oppure agente sui propri record. */
async function ensureCrmCollection(pb, existingByName) {
  let col = existingByName.get('crm_contatti');
  if (!col) {
    console.log('CREATE collection crm_contatti');
    if (DRY_RUN) return;
    // Regole temporanee: quelle definitive citano `agente`, che esiste solo dopo la relation.
    col = await pb.collections.create({
      name: 'crm_contatti',
      type: 'base',
      listRule: AUTHED,
      viewRule: AUTHED,
      createRule: AUTHED,
      updateRule: AUTHED,
      deleteRule: AUTHED,
      fields: CRM_SCALAR_FIELDS.map(newFieldPayload)
    });
    existingByName.set('crm_contatti', col);
  } else {
    const missing = CRM_SCALAR_FIELDS.filter((f) => !fieldExists(col.fields, f.name));
    if (missing.length) {
      console.log(`UPDATE  crm_contatti: + ${missing.map((f) => f.name).join(', ')}`);
      if (!DRY_RUN) {
        col = await pb.collections.update(col.id, {
          fields: [...(col.fields || []), ...missing.map(newFieldPayload)]
        });
        existingByName.set('crm_contatti', col);
      }
    } else {
      console.log('OK      crm_contatti');
    }
  }

  if (DRY_RUN || !col) return;

  const clients = existingByName.get('clients');
  await ensureRelation(pb, existingByName, 'crm_contatti', {
    name: 'agente',
    type: 'relation',
    required: false,
    collectionId: '_pb_users_auth_',
    maxSelect: 1,
    cascadeDelete: false
  });
  if (clients) {
    await ensureRelation(pb, existingByName, 'crm_contatti', {
      name: 'cliente',
      type: 'relation',
      required: false,
      collectionId: clients.id,
      maxSelect: 1,
      cascadeDelete: false
    });
  } else {
    console.warn('SKIP    crm_contatti.cliente: collection clients assente');
  }
  const crm = existingByName.get('crm_contatti');
  if (crm) {
    await ensureRelation(pb, existingByName, 'crm_contatti', {
      name: 'organizzazioni',
      type: 'relation',
      required: false,
      collectionId: crm.id,
      maxSelect: 8,
      cascadeDelete: false
    });
  }

  const fresh = existingByName.get('crm_contatti');
  if (fresh && rulesNeedCrmLock(fresh)) {
    console.log('RULES   crm_contatti');
    const updated = await pb.collections.update(fresh.id, CRM_RULES);
    existingByName.set('crm_contatti', updated);
  }
}

/** Compila solo gli ordini ancora senza stato pagamento. Una fattura già pagata diventa «pagato». */
async function ensureOrderPayment(pb) {
  if (DRY_RUN) return;
  const orders = await pb.collection('orders').getFullList({ fields: 'id,stato_pagamento' });
  const missing = orders.filter((row) => !row.stato_pagamento);
  if (!missing.length) {
    console.log('OK      orders.stato_pagamento');
    return;
  }
  const paid = new Set();
  try {
    const invoices = await pb.collection('invoices').getFullList({
      filter: 'stato = "pagata"',
      fields: 'id,ordine,tipo,stato'
    });
    for (const invoice of invoices) {
      if (invoice.ordine && invoice.tipo !== 'proforma') paid.add(invoice.ordine);
    }
  } catch (err) {
    console.warn('SKIP    invoices per stato pagamento:', err?.message || err);
  }
  let n = 0;
  for (const row of missing) {
    await pb.collection('orders').update(row.id, {
      stato_pagamento: paid.has(row.id) ? 'pagato' : 'da_incassare'
    });
    n += 1;
  }
  console.log(`UPDATE  orders.stato_pagamento: ${n}`);
}

const STAFF_RULE =
  '@request.auth.id != "" && (@request.auth.ruolo = "admin" || @request.auth.ruolo = "magazziniere" || @request.auth.role = "admin")';

async function ensureExpenseDocumento(pb, existingByName) {
  const col = existingByName.get('expenses');
  if (!col) {
    console.log('SKIP    expenses: collection assente');
    return;
  }
  if (fieldExists(col.fields, 'documento')) {
    console.log('OK      expenses.documento');
    return;
  }
  console.log('UPDATE  expenses: + documento');
  if (DRY_RUN) return;
  const updated = await pb.collections.update(col.id, {
    fields: [
      ...(col.fields || []),
      newFieldPayload({
        name: 'documento',
        type: 'select',
        required: false,
        maxSelect: 1,
        values: ['fattura', 'scontrino', 'nessuno']
      })
    ]
  });
  existingByName.set('expenses', updated);
}

async function ensureOrderFiles(pb, existingByName) {
  const orders = existingByName.get('orders');
  if (!orders) {
    console.log('SKIP    order_files: orders assente');
    return;
  }
  let col = existingByName.get('order_files');
  const scalars = [
    {
      name: 'tipo',
      type: 'select',
      required: true,
      maxSelect: 1,
      values: ['proforma', 'fattura', 'ricevuta', 'altro']
    },
    { name: 'nota', type: 'text', required: false },
    { name: 'file', type: 'file', required: true, maxSelect: 1, maxSize: 20000000, mimeTypes: [] },
    { name: 'created', type: 'autodate', onCreate: true, onUpdate: false },
    { name: 'updated', type: 'autodate', onCreate: true, onUpdate: true }
  ];
  if (!col) {
    console.log('CREATE collection order_files');
    if (DRY_RUN) return;
    col = await pb.collections.create({
      name: 'order_files',
      type: 'base',
      listRule: ADMIN_RULE,
      viewRule: ADMIN_RULE,
      createRule: ADMIN_RULE,
      updateRule: ADMIN_RULE,
      deleteRule: ADMIN_RULE,
      fields: scalars.map(newFieldPayload)
    });
    existingByName.set('order_files', col);
  }
  await ensureRelation(pb, existingByName, 'order_files', {
    name: 'ordine',
    type: 'relation',
    required: true,
    collectionId: orders.id,
    maxSelect: 1,
    cascadeDelete: true
  });
}

async function ensureColella(pb, existingByName) {
  const products = existingByName.get('products');
  if (!products) {
    console.log('SKIP    colella: products assente');
    return;
  }
  const rules = {
    listRule: STAFF_RULE,
    viewRule: STAFF_RULE,
    createRule: STAFF_RULE,
    updateRule: STAFF_RULE,
    deleteRule: STAFF_RULE
  };
  let stock = existingByName.get('colella_giacenze');
  if (!stock) {
    console.log('CREATE collection colella_giacenze');
    if (!DRY_RUN) {
      stock = await pb.collections.create({
        name: 'colella_giacenze',
        type: 'base',
        ...rules,
        fields: [
          { name: 'quantita', type: 'number', required: true },
          { name: 'prezzo', type: 'number', required: false },
          { name: 'created', type: 'autodate', onCreate: true, onUpdate: false },
          { name: 'updated', type: 'autodate', onCreate: true, onUpdate: true }
        ].map(newFieldPayload)
      });
      existingByName.set('colella_giacenze', stock);
    }
  }
  let moves = existingByName.get('colella_movimenti');
  if (!moves) {
    console.log('CREATE collection colella_movimenti');
    if (!DRY_RUN) {
      moves = await pb.collections.create({
        name: 'colella_movimenti',
        type: 'base',
        ...rules,
        fields: [
          {
            name: 'tipo',
            type: 'select',
            required: true,
            maxSelect: 1,
            values: ['spedizione', 'vendita', 'rettifica']
          },
          { name: 'quantita', type: 'number', required: true },
          { name: 'prezzo', type: 'number', required: false },
          { name: 'importo', type: 'number', required: false },
          { name: 'con_fattura', type: 'bool', required: false },
          { name: 'data', type: 'date', required: false },
          { name: 'note', type: 'text', required: false },
          { name: 'created', type: 'autodate', onCreate: true, onUpdate: false },
          { name: 'updated', type: 'autodate', onCreate: true, onUpdate: true }
        ].map(newFieldPayload)
      });
      existingByName.set('colella_movimenti', moves);
    }
  }
  if (DRY_RUN) return;
  const stockNow = existingByName.get('colella_giacenze');
  const qtyField = stockNow?.fields?.find((f) => f.name === 'quantita');
  if (qtyField?.required) {
    console.log('UPDATE  colella_giacenze: quantita può essere 0');
    const updated = await pb.collections.update(stockNow.id, {
      fields: stockNow.fields.map((f) => (f.name === 'quantita' ? { ...f, required: false } : f))
    });
    existingByName.set('colella_giacenze', updated);
  }
  await ensureRelation(pb, existingByName, 'colella_giacenze', {
    name: 'prodotto',
    type: 'relation',
    required: true,
    collectionId: products.id,
    maxSelect: 1,
    cascadeDelete: false
  });
  await ensureRelation(pb, existingByName, 'colella_movimenti', {
    name: 'prodotto',
    type: 'relation',
    required: true,
    collectionId: products.id,
    maxSelect: 1,
    cascadeDelete: false
  });
}

async function addMissingFields(pb, existingByName, name, fields) {
  const col = existingByName.get(name);
  if (!col) return;
  const missing = fields.filter((f) => !fieldExists(col.fields, f.name));
  if (!missing.length) return;
  console.log(`UPDATE  ${name}: + ${missing.map((f) => f.name).join(', ')}`);
  if (DRY_RUN) return;
  const updated = await pb.collections.update(col.id, {
    fields: [...(col.fields || []), ...missing.map(newFieldPayload)]
  });
  existingByName.set(name, updated);
}

async function createBase(pb, existingByName, name, rules, fields) {
  if (existingByName.get(name)) return existingByName.get(name);
  console.log(`CREATE collection ${name}`);
  if (DRY_RUN) return null;
  const col = await pb.collections.create({
    name,
    type: 'base',
    ...rules,
    fields: fields.map(newFieldPayload)
  });
  existingByName.set(name, col);
  return col;
}

async function ensureLotti(pb, existingByName) {
  const products = existingByName.get('products');
  if (!products) return;
  const staff = {
    listRule: STAFF_RULE,
    viewRule: STAFF_RULE,
    createRule: STAFF_RULE,
    updateRule: STAFF_RULE,
    deleteRule: STAFF_RULE
  };
  await addMissingFields(pb, existingByName, 'inventory_movements', [
    { name: 'prezzo_unitario', type: 'number', required: false }
  ]);
  await createBase(pb, existingByName, 'inventory_lots', staff, [
    { name: 'lotto_interno', type: 'text', required: false },
    { name: 'lotto_dogana', type: 'text', required: false },
    { name: 'quantita', type: 'number', required: false },
    { name: 'quantita_iniziale', type: 'number', required: false },
    { name: 'prezzo_unitario', type: 'number', required: false },
    { name: 'numero_documento', type: 'text', required: false },
    { name: 'fornitore', type: 'text', required: false },
    { name: 'data', type: 'date', required: false },
    { name: 'note', type: 'text', required: false },
    { name: 'created', type: 'autodate', onCreate: true, onUpdate: false },
    { name: 'updated', type: 'autodate', onCreate: true, onUpdate: true }
  ]);
  await createBase(pb, existingByName, 'carichi_fornitore', staff, [
    { name: 'fornitore', type: 'text', required: false },
    { name: 'numero', type: 'text', required: false },
    { name: 'data', type: 'date', required: false },
    { name: 'note', type: 'text', required: false },
    { name: 'file', type: 'file', required: false, maxSelect: 1, maxSize: 20000000, mimeTypes: [] },
    { name: 'created', type: 'autodate', onCreate: true, onUpdate: false },
    { name: 'updated', type: 'autodate', onCreate: true, onUpdate: true }
  ]);
  if (DRY_RUN) return;
  await ensureRelation(pb, existingByName, 'inventory_lots', {
    name: 'prodotto',
    type: 'relation',
    required: true,
    collectionId: products.id,
    maxSelect: 1,
    cascadeDelete: false
  });
}

async function ensureAgentiEsterni(pb, existingByName) {
  const products = existingByName.get('products');
  const orders = existingByName.get('orders');
  const admin = {
    listRule: ADMIN_RULE,
    viewRule: ADMIN_RULE,
    createRule: ADMIN_RULE,
    updateRule: ADMIN_RULE,
    deleteRule: ADMIN_RULE
  };
  await createBase(pb, existingByName, 'agenti_esterni', admin, [
    { name: 'nome', type: 'text', required: true },
    { name: 'citta', type: 'text', required: false },
    { name: 'paese', type: 'text', required: false },
    { name: 'note', type: 'text', required: false },
    { name: 'attivo', type: 'bool', required: false },
    {
      name: 'tipo',
      type: 'select',
      required: false,
      maxSelect: 1,
      values: ['esterno', 'estero']
    },
    { name: 'created', type: 'autodate', onCreate: true, onUpdate: false },
    { name: 'updated', type: 'autodate', onCreate: true, onUpdate: true }
  ]);
  await addMissingFields(pb, existingByName, 'agenti_esterni', [
    { name: 'paese', type: 'text', required: false },
    {
      name: 'tipo',
      type: 'select',
      required: false,
      maxSelect: 1,
      values: ['esterno', 'estero']
    }
  ]);
  await createBase(pb, existingByName, 'deposito_giacenze', admin, [
    { name: 'quantita', type: 'number', required: false },
    { name: 'prezzo', type: 'number', required: false },
    { name: 'created', type: 'autodate', onCreate: true, onUpdate: false },
    { name: 'updated', type: 'autodate', onCreate: true, onUpdate: true }
  ]);
  await createBase(pb, existingByName, 'deposito_movimenti', admin, [
    {
      name: 'tipo',
      type: 'select',
      required: true,
      maxSelect: 1,
      values: ['spedizione', 'vendita', 'rettifica']
    },
    { name: 'quantita', type: 'number', required: true },
    { name: 'prezzo', type: 'number', required: false },
    { name: 'importo', type: 'number', required: false },
    { name: 'con_fattura', type: 'bool', required: false },
    { name: 'data', type: 'date', required: false },
    { name: 'note', type: 'text', required: false },
    { name: 'created', type: 'autodate', onCreate: true, onUpdate: false },
    { name: 'updated', type: 'autodate', onCreate: true, onUpdate: true }
  ]);
  if (DRY_RUN || !products) return;
  const agenti = existingByName.get('agenti_esterni');
  if (!agenti) return;
  await ensureRelation(pb, existingByName, 'deposito_giacenze', {
    name: 'agente',
    type: 'relation',
    required: true,
    collectionId: agenti.id,
    maxSelect: 1,
    cascadeDelete: true
  });
  await ensureRelation(pb, existingByName, 'deposito_giacenze', {
    name: 'prodotto',
    type: 'relation',
    required: true,
    collectionId: products.id,
    maxSelect: 1,
    cascadeDelete: false
  });
  await ensureRelation(pb, existingByName, 'deposito_movimenti', {
    name: 'agente',
    type: 'relation',
    required: true,
    collectionId: agenti.id,
    maxSelect: 1,
    cascadeDelete: true
  });
  await ensureRelation(pb, existingByName, 'deposito_movimenti', {
    name: 'prodotto',
    type: 'relation',
    required: true,
    collectionId: products.id,
    maxSelect: 1,
    cascadeDelete: false
  });
  if (orders) {
    await ensureRelation(pb, existingByName, 'orders', {
      name: 'agente_esterno',
      type: 'relation',
      required: false,
      collectionId: agenti.id,
      maxSelect: 1,
      cascadeDelete: false
    });
  }
}

async function main() {
  const pb = new PocketBase(PB_URL);
  pb.autoCancellation(false);

  console.log(`PocketBase: ${PB_URL}${DRY_RUN ? ' (dry-run)' : ''}`);
  const mode = await authAdmin(pb);
  console.log(`Auth OK (${mode})`);

  const all = await pb.collections.getFullList({ batch: 200 });
  const existingByName = new Map(all.map((c) => [c.name, c]));

  for (const def of SCHEMA) {
    await ensureCollection(pb, def, existingByName);
  }

  await ensureClientHandoffFields(pb, existingByName);
  await ensureCrmCollection(pb, existingByName);
  await ensureOrderPayment(pb);
  await ensureExpenseDocumento(pb, existingByName);
  await ensureOrderFiles(pb, existingByName);
  await ensureColella(pb, existingByName);
  await ensureLotti(pb, existingByName);
  await ensureAgentiEsterni(pb, existingByName);

  // Relazioni che dipendono da ID collection già create
  const tasks = existingByName.get('admin_tasks');
  const folders = existingByName.get('note_folders');

  if (tasks) {
    await ensureRelation(pb, existingByName, 'admin_tasks', {
      name: 'parent',
      type: 'relation',
      required: false,
      collectionId: tasks.id,
      maxSelect: 1,
      cascadeDelete: false
    });
    await ensureRelation(pb, existingByName, 'task_attachments', {
      name: 'task',
      type: 'relation',
      required: true,
      collectionId: tasks.id,
      maxSelect: 1,
      cascadeDelete: true
    });
  }

  if (folders) {
    await ensureRelation(pb, existingByName, 'note_folders', {
      name: 'genitore',
      type: 'relation',
      required: false,
      collectionId: folders.id,
      maxSelect: 1,
      cascadeDelete: false
    });
    await ensureRelation(pb, existingByName, 'admin_notes', {
      name: 'cartella',
      type: 'relation',
      required: false,
      collectionId: folders.id,
      maxSelect: 1,
      cascadeDelete: false
    });
  }

  // Smoke test: crea e cancella un record di prova su activity_log se esiste
  const logCol = existingByName.get('activity_log');
  if (logCol && !DRY_RUN) {
    try {
      const row = await pb.collection('activity_log').create({
        azione: 'schema_sync_smoke_test',
        collection_rif: 'system',
        record_rif: 'sync',
        dettagli: JSON.stringify({ messaggio: 'sync-pocketbase-schema ok', at: new Date().toISOString() })
      });
      await pb.collection('activity_log').delete(row.id);
      console.log('SMOKE   activity_log create/delete OK');
    } catch (e) {
      console.warn('SMOKE   activity_log saltato:', e?.message || e);
    }
  }

  console.log('Fatto.');
}

main().catch((e) => {
  console.error('ERRORE:', e?.message || e);
  if (e?.response) console.error(JSON.stringify(e.response, null, 2));
  process.exit(1);
});

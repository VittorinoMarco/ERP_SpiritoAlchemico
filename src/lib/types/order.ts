import type { RecordModel } from 'pocketbase';

export type OrderStato = 'bozza' | 'confermato' | 'spedito' | 'consegnato' | 'completato' | 'annullato';
export type OrderPagamento = 'da_incassare' | 'parziale' | 'pagato';
export type OrderCanale = 'horeca' | 'ecommerce' | 'diretto';

export interface Order extends RecordModel {
  numero_ordine?: string;
  cliente: string;
  agente?: string;
  data_ordine: string;
  stato: OrderStato;
  canale: OrderCanale;
  totale: number;
  totale_imponibile?: number;
  iva?: number;
  iva_percentuale?: number;
  note?: string;
  ddt_numero?: string;
  /** false = vendita senza fattura: non entra nel fatturato. Assente o true = con fattura. */
  con_fattura?: boolean;
  /** Indipendente dalla spedizione. Assente = da incassare. */
  stato_pagamento?: OrderPagamento | string;
  /** Agente senza accesso, gestito dall’admin. Non è un utente e non matura provvigione da solo. */
  agente_esterno?: string;
}

export interface OrderItem extends RecordModel {
  ordine: string;
  prodotto: string;
  quantita: number;
  prezzo_unitario: number;
  sconto_percentuale?: number;
  totale_riga: number;
}

export const STATO_LABELS: Record<OrderStato, string> = {
  bozza: 'Bozza',
  confermato: 'Confermato',
  spedito: 'Spedito',
  consegnato: 'Consegnato',
  completato: 'Consegnato',
  annullato: 'Annullato'
};

export const STATO_BADGE_COLORS: Record<OrderStato, string> = {
  bozza: 'bg-amber-100 text-amber-800',
  confermato: 'bg-sky-100 text-sky-800',
  spedito: 'bg-indigo-100 text-indigo-800',
  consegnato: 'bg-green-100 text-green-800',
  completato: 'bg-green-100 text-green-800',
  annullato: 'bg-rose-100 text-rose-800'
};

export const CANALE_LABELS: Record<OrderCanale, string> = {
  horeca: 'HORECA',
  ecommerce: 'E-commerce',
  diretto: 'Diretto'
};

export const CANALE_BADGE_COLORS: Record<OrderCanale, string> = {
  horeca: 'bg-amber-100 text-amber-800',
  ecommerce: 'bg-sky-100 text-sky-800',
  diretto: 'bg-violet-100 text-violet-800'
};

export const PAGAMENTO_STATI: OrderPagamento[] = ['da_incassare', 'parziale', 'pagato'];

export const PAGAMENTO_LABELS: Record<OrderPagamento, string> = {
  da_incassare: 'Da incassare',
  parziale: 'Parziale',
  pagato: 'Pagato'
};

export const PAGAMENTO_BADGE_COLORS: Record<OrderPagamento, string> = {
  da_incassare: 'bg-amber-100 text-amber-900',
  parziale: 'bg-orange-100 text-orange-900',
  pagato: 'bg-emerald-100 text-emerald-800'
};

export function pagamentoOf(value?: string | null): OrderPagamento {
  if (value === 'parziale' || value === 'pagato') return value;
  return 'da_incassare';
}

export const STATO_STEPS: OrderStato[] = ['bozza', 'confermato', 'spedito', 'consegnato'];

export const STATO_HINTS: Partial<Record<OrderStato, string>> = {
  bozza: 'Proposta',
  confermato: 'Scarica il magazzino',
  spedito: 'Solo transito',
  consegnato: 'Chiude la vendita'
};
// completato è equivalente a consegnato (usato da PocketBase)
export const STATO_CONSEGNATO_VALUES = ['consegnato', 'completato'] as const;

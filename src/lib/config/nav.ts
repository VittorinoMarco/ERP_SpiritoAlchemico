import {
  House,
  ShoppingBag,
  Users,
  UserCircle,
  FileText,
  Package,
  Boxes,
  Store,
  Wallet,
  ChartColumn,
  Kanban,
  StickyNote,
  Sparkles,
  Activity,
  Settings,
  UserPlus,
  Contact,
  UserRound,
  Globe
} from 'lucide-svelte';
import type { Role } from '$lib/stores/auth';

export type NavItem = {
  id: string;
  label: string;
  /** Etichetta breve per la barra in basso */
  short?: string;
  href: string;
  icon: typeof House;
  roles: Role[];
  /** Pagina raggiunta dalle schede di un'altra voce: non compare nei menu. */
  parent?: string;
};

const ALL: Role[] = ['admin', 'agente', 'magazziniere'];

export const NAV_ITEMS: NavItem[] = [
  { id: 'dashboard', label: 'Home', href: '/', icon: House, roles: ALL },
  { id: 'ordini', label: 'Ordini', href: '/ordini', icon: ShoppingBag, roles: ['admin', 'agente'] },
  { id: 'clienti', label: 'Clienti', href: '/clienti', icon: Users, roles: ['admin', 'agente'] },
  { id: 'crm', label: 'CRM', href: '/crm', icon: Contact, roles: ['admin', 'agente'], parent: 'clienti' },
  { id: 'magazzino', label: 'Magazzino', short: 'Scorte', href: '/magazzino', icon: Boxes, roles: ['admin', 'magazziniere'] },
  { id: 'prodotti', label: 'Prodotti', href: '/prodotti', icon: Package, roles: ['admin'] },
  { id: 'agenti', label: 'Agenti', href: '/agenti', icon: UserCircle, roles: ['admin'] },
  { id: 'agenti-esterni', label: 'Agenti esterni', href: '/agenti-esterni', icon: UserRound, roles: ['admin'], parent: 'agenti' },
  { id: 'agenti-esteri', label: 'Importatori', href: '/agenti-esteri', icon: Globe, roles: ['admin'], parent: 'agenti' },
  { id: 'colella', label: 'Colella', href: '/colella', icon: Store, roles: ['admin', 'magazziniere'], parent: 'agenti' },
  { id: 'uscite', label: 'Uscite', href: '/uscite', icon: Wallet, roles: ['admin'] },
  { id: 'analytics', label: 'Numeri', href: '/analytics', icon: ChartColumn, roles: ['admin'] },
  { id: 'fatture', label: 'Proforme', href: '/fatture', icon: FileText, roles: ['admin'] },
  { id: 'tasks', label: 'Task', href: '/tasks', icon: Kanban, roles: ['admin'] },
  { id: 'note', label: 'Note', href: '/note', icon: StickyNote, roles: ['admin'] },
  { id: 'assistente', label: 'Assistente', href: '/assistente', icon: Sparkles, roles: ALL },
  { id: 'attivita', label: 'Attività', href: '/attivita', icon: Activity, roles: ALL }
];

export const SETTINGS_ITEM: NavItem = {
  id: 'impostazioni',
  label: 'Impostazioni',
  href: '/impostazioni',
  icon: Settings,
  roles: ALL
};

export const INVITE_ITEM: NavItem = {
  id: 'utenti',
  label: 'Nuovo utente',
  href: '/register',
  icon: UserPlus,
  roles: ['admin']
};

/** Barra laterale su computer; il resto sta in «Altro». */
export const RAIL_IDS: Record<Role, string[]> = {
  admin: ['dashboard', 'ordini', 'clienti', 'magazzino', 'prodotti', 'agenti', 'uscite', 'analytics'],
  agente: ['dashboard', 'ordini', 'clienti', 'assistente'],
  magazziniere: ['dashboard', 'magazzino', 'colella', 'assistente']
};

/** Barra in basso sul telefono: due voci, il tasto +, una voce e il menu. */
export const TAB_IDS: Record<Role, string[]> = {
  admin: ['dashboard', 'ordini', 'clienti'],
  agente: ['dashboard', 'ordini', 'clienti'],
  magazziniere: ['dashboard', 'magazzino', 'colella']
};

export function itemsForRole(role: Role | null): NavItem[] {
  if (!role) return [];
  return NAV_ITEMS.filter((i) => i.roles.includes(role));
}

const ALL_ROUTES: NavItem[] = [...NAV_ITEMS, SETTINGS_ITEM, INVITE_ITEM];

/** Voce di menu a cui appartiene un percorso (match più specifico). */
export function matchNavItem(pathname: string): NavItem | null {
  if (pathname === '/' || pathname === '') return NAV_ITEMS[0];
  let best: NavItem | null = null;
  for (const item of ALL_ROUTES) {
    if (item.href === '/') continue;
    if (pathname === item.href || pathname.startsWith(item.href + '/')) {
      if (!best || item.href.length > best.href.length) best = item;
    }
  }
  return best;
}

/** Voce da accendere nel menu: le pagine a schede accendono la voce madre, se il ruolo la vede. */
export function activeNavId(pathname: string, visible: string[]): string {
  const item = matchNavItem(pathname);
  if (!item) return '';
  if (visible.includes(item.id)) return item.id;
  return item.parent ?? item.id;
}

/** Guard centralizzato: quali ruoli possono aprire un percorso. */
export function canAccess(role: Role | null, pathname: string): boolean {
  if (!role) return false;
  const item = matchNavItem(pathname);
  // Percorsi non mappati (404 ecc.): lasciamo passare, ci pensa la pagina di errore
  if (!item) return true;
  return item.roles.includes(role);
}

export type SectionTab = { id: string; label: string; href: string; hint: string; roles: Role[] };

/** Schede in cima alle pagine elenco: stessa famiglia, significato scritto chiaro. */
export const SECTIONS: SectionTab[][] = [
  [
    { id: 'clienti', label: 'Clienti', href: '/clienti', hint: 'Chi compra già. Solo questi si possono scegliere in un ordine.', roles: ['admin', 'agente'] },
    { id: 'crm', label: 'Da acquisire', href: '/crm', hint: 'Contatti ancora da convincere. Quando diventano «Acquisito» passano tra i clienti.', roles: ['admin', 'agente'] }
  ],
  [
    { id: 'agenti', label: 'Con accesso', href: '/agenti', hint: 'Entrano nel gestionale con la loro email e maturano provvigioni.', roles: ['admin'] },
    { id: 'agenti-esterni', label: 'Esterni', href: '/agenti-esterni', hint: 'Agenti in Italia senza accesso: la loro merce e le loro vendite le segni tu.', roles: ['admin'] },
    { id: 'agenti-esteri', label: 'Importatori', href: '/agenti-esteri', hint: 'Importatori all’estero, senza accesso: merce e vendite le segni tu.', roles: ['admin'] },
    { id: 'colella', label: 'Colella', href: '/colella', hint: 'Deposito di Colella: ha una giacenza sua.', roles: ['admin', 'magazziniere'] }
  ]
];

export function sectionFor(pathname: string, role: Role | null): SectionTab[] {
  if (!role) return [];
  const group = SECTIONS.find((tabs) => tabs.some((t) => t.href === pathname));
  return group?.filter((t) => t.roles.includes(role)) ?? [];
}

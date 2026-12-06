import {
  OFFER_CHANGEABLE_STATUSES,
  SUBSCRIPTION_REMINDER_DAYS,
  type SubscriptionTarget,
} from '#domain/billing/code_legacy/subscription_lifecycle_rules'

/**
 * =========================================================================
 *  SOUSCRIPTIONS — règles pures, sans I/O
 * =========================================================================
 *
 * Une souscription lie une organisation à une offre pour UN groupe de
 * véhicules. Son tarif appliqué est FORFAITAIRE (il ne dépend ni des
 * véhicules ni du groupe) : prix de l'offre figé − remise en montant.
 */

/*
Etat des subscriptions active / inactive / suspendue ou terminée
*/
export const SUBSCRIPTION_STATUSES = ['draft', 'active', 'suspended', 'terminated'] as const
export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number]

/** Statuts possibles à la création. */
/*
Statut possible à la creation d'une offre
*/
export const INITIAL_SUBSCRIPTION_STATUSES = ['draft', 'active'] as const

/**
 * Transitions autorisées. `terminated` est définitif : une flotte résiliée
 * repart sur une nouvelle souscription.
 */
/*
Transition Typée
*/
export const SUBSCRIPTION_TRANSITIONS: Record<SubscriptionStatus, readonly SubscriptionStatus[]> = {
  draft: ['active', 'terminated'],
  active: ['suspended', 'terminated'],
  suspended: ['active', 'terminated'],
  terminated: [],
}

/*
Fonction qui inclut si un statut peut transiter
*/
export function canTransition(from: SubscriptionStatus, to: SubscriptionStatus): boolean {
  return SUBSCRIPTION_TRANSITIONS[from].includes(to)
}

/** Seules les souscriptions actives ouvrent les pages du tableau de bord du distributeur. */
/*
Souscriptions active pour le tableau de bord d'un distributeur.
*/
export function grantsAccess(status: string): boolean {
  return status === 'active'
}

/** Référence saisie (même règle que `ck_subscriptions_reference`). */
/*
Réference saisie avec des regex
*/
export const SUBSCRIPTION_REFERENCE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_/.-]{1,39}$/

/** « 15000.5 » → 1500050 centimes (sans arrondi flottant). */
function toCents(value: string | number): bigint {
  const texte = typeof value === 'number' ? value.toFixed(2) : value.trim()
  const negatif = texte.startsWith('-')
  const [entier, decimales = ''] = texte.replace('-', '').split('.')
  const centimes = BigInt(entier || '0') * 100n + BigInt((decimales + '00').slice(0, 2))
  return negatif ? -centimes : centimes
}

function fromCents(centimes: bigint): string {
  const negatif = centimes < 0n
  const texte = (negatif ? -centimes : centimes).toString().padStart(3, '0')
  return `${negatif ? '-' : ''}${texte.slice(0, -2)}.${texte.slice(-2)}`
}

/**
 * Tarif appliqué : prix de l'offre − remise, au centime. Rend « 13000.00 ».
 * (Même calcul que la colonne générée `subscriptions.total_price`.)
 */
/*
Tarif total appliqué sur l'offre et la remise
*/
export function subscriptionTotal(
  offerPrice: string | number,
  discount: string | number = 0
): string {
  return fromCents(toCents(offerPrice) - toCents(discount))
}

/** La remise est-elle valable ? (même règle que `ck_subscriptions_discount`) */
/*
Fonction pour déterminée si la remise est valable ou non.
*/
export function discountProblem(
  offerPrice: string | number,
  discount: string | number
): string | null {
  if (toCents(discount) < 0n) return 'La remise ne peut pas être négative'
  if (toCents(discount) > toCents(offerPrice)) {
    return "La remise ne peut pas dépasser le prix de l'offre"
  }
  return null
}

// ---------------------------------------------------------------------------
//  Cible : une flotte OU un client final (opérateur) — migration 030
// ---------------------------------------------------------------------------
/*
Ciblage pour les souscriptions pour les groupes de vehicules ou les opérateurs
*/
// Depuis la migration 040 : une flotte (client final) OU le compte d'un
// distributeur (`vehicle_group_id` NULL) — l'opérateur n'existe plus.

// ---------------------------------------------------------------------------
//  Distributeurs, changement d'offre et échéances — migration 040
// ---------------------------------------------------------------------------
/*
Fonctions du cycle de vie : constantes dans code_legacy/subscription_lifecycle_rules.ts
*/

/** Cible d'une souscription selon le type de l'organisation. */
export function subscriptionTargetOf(organizationKind: string): SubscriptionTarget {
  return organizationKind === 'distributor' ? 'account' : 'fleet'
}

/** Peut-on changer l'offre de cette souscription ? */
export function canChangeOffer(status: string): boolean {
  return (OFFER_CHANGEABLE_STATUSES as readonly string[]).includes(status)
}

/**
 * Une offre tient-elle dans celle du distributeur ? Le client final dépend de
 * l'offre de son distributeur : il ne peut souscrire qu'une offre dont TOUTES
 * les sous-fonctionnalités sont incluses dans celle-ci.
 * Renvoie les clés en trop (vide = l'offre tient).
 */
export function keysOutsideOffer(
  offerKeys: Iterable<string>,
  distributorKeys: Iterable<string>
): string[] {
  const permises = new Set(distributorKeys)
  return [...new Set(offerKeys)].filter((k) => !permises.has(k))
}

/**
 * Pages effectives d'une organisation : les siennes, bornées par l'offre
 * active de son distributeur s'il en a un (`null` = client direct de SISBM).
 */
export function effectiveFeatureKeys(
  ownKeys: Iterable<string>,
  distributorKeys: Iterable<string> | null
): string[] {
  const propres = [...new Set(ownKeys)]
  if (distributorKeys === null) return propres
  const permises = new Set(distributorKeys)
  return propres.filter((k) => permises.has(k))
}

/** Jours calendaires de `today` à `endDate` (dates ISO `AAAA-MM-JJ`). Négatif = dépassée. */
export function daysUntil(endDate: string, today: string): number {
  const jour = (iso: string) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10))
  return Math.round((jour(endDate) - jour(today)) / 86_400_000)
}

/**
 * La date de fin est INCLUSE : la souscription vaut jusqu'au soir de
 * `endDate`. Elle se termine le lendemain.
 */
export function isExpired(endDate: string | null, today: string): boolean {
  return endDate !== null && daysUntil(endDate, today) < 0
}

/**
 * Rappel dû aujourd'hui : le plus PROCHE palier atteint (J-30, J-7, J-1).
 * Un passage manqué ne rattrape pas les paliers dépassés : à J-5 sans rappel
 * envoyé, seul J-7 part, pas J-30. Le jour même (J-0), le palier J-1 vaut
 * encore s'il n'est pas parti. `null` : rien à envoyer.
 */
export function dueReminderStage(
  daysLeft: number,
  stages: readonly number[] = SUBSCRIPTION_REMINDER_DAYS
): number | null {
  if (daysLeft < 0) return null
  const tries = [...stages].sort((a, b) => a - b)
  return tries.find((palier) => daysLeft <= palier) ?? null
}

/**
 * Date de fin par défaut d'une nouvelle période : début + N mois − 1 jour
 * (mensuel du 4 décembre → 3 janvier). Fin de mois bornée (31 janvier + 1 mois
 * → 28 ou 29 février − 1 jour).
 */
export function periodEndDate(startDate: string, months: number): string {
  const an = +startDate.slice(0, 4)
  const mois = +startDate.slice(5, 7) - 1 + months
  const jour = +startDate.slice(8, 10)
  const anCible = an + Math.floor(mois / 12)
  const moisCible = ((mois % 12) + 12) % 12
  const dernier = new Date(Date.UTC(anCible, moisCible + 1, 0)).getUTCDate()
  const cible = new Date(Date.UTC(anCible, moisCible, Math.min(jour, dernier)))
  cible.setUTCDate(cible.getUTCDate() - 1)
  return cible.toISOString().slice(0, 10)
}

/** Clé d'idempotence d'un rappel : une par palier, adresse et date de fin (une prolongation relance). */
export function reminderDedupKey(
  subscriptionId: string,
  stage: number,
  endDate: string,
  address: string
): string {
  return `subscription:${subscriptionId}:reminder:J-${stage}:${endDate}:${address.toLowerCase()}`
}

/** Clé d'idempotence de l'avis de fin : un seul par souscription et adresse. */
export function endedNoticeDedupKey(subscriptionId: string, address: string): string {
  return `subscription:${subscriptionId}:ended:${address.toLowerCase()}`
}

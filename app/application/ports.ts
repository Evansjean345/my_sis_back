import type { DomainError, Result, TransactionScope } from '#domain/kernel'
//porté d'une transaction
export type { TransactionScope } from '#domain/kernel'

/**
 * Ports de la couche application.
 *
 * Ce sont des INTERFACES. Les implémentations vivent dans `infrastructure/`
 * et sont branchées dans `start/container.ts`. C'est l'inversion de dépendance :
 * l'application déclare ce dont elle a besoin, l'infrastructure s'y conforme.
 *
 * Bénéfice concret : un cas d'usage se teste sans base de données, sans Redis
 * et sans Flespi — on injecte des doubles en mémoire.
 */

// ---------------------------------------------------------------------------
// Cas d'usage
// ---------------------------------------------------------------------------

/**
 * Un cas d'usage = une intention métier = une transaction.
 * Pas de `getVehicleAndAlsoUpdateItAndSendMail` : une intention, un objet.
 */
//cas d'usage entré /sortie / erreur d'une transaction
export interface UseCase<TInput, TOutput, TError extends DomainError = DomainError> {
  execute(input: TInput): Promise<Result<TOutput, TError>>
}

/** Contexte d'exécution : qui agit, pour quelle organisation, depuis où. */
//contexte d'eecution d'une organisation /user/type-sytem ou autre/ip /userAgent(navigateur)/id de la requete
export interface ExecutionContext {
  readonly actorId: string | null
  readonly actorType: 'user' | 'system' | 'policy' | 'api'
  readonly organizationId: string
  readonly ip?: string
  readonly userAgent?: string
  readonly requestId?: string
}

// ---------------------------------------------------------------------------
// Unit of Work
// ---------------------------------------------------------------------------
//lecture envoyée/lectture/repeté/formatage
export type IsolationLevel = 'read committed' | 'repeatable read' | 'serializable'

/**
 * Frontière transactionnelle explicite.
 *
 * Le niveau d'isolation est un paramètre du cas d'usage, pas une constante
 * globale : l'ingestion de positions tourne en `read committed`, une commande
 * d'immobilisation en `serializable` (cf. doc modélisation §2-c).
 *
 * Les événements de domaine collectés pendant la transaction sont écrits dans
 * l'outbox AVANT le commit, et publiés seulement après. Aucun appel réseau
 * n'est fait à l'intérieur de la transaction.
 */
export interface UnitOfWork {
  run<T>(
    handler: (tx: TransactionScope) => Promise<T>,
    options?: { isolationLevel?: IsolationLevel }
  ): Promise<T>
}

// ---------------------------------------------------------------------------
// Services techniques
// ---------------------------------------------------------------------------

/**
 * Le temps est une dépendance, pas un fait global.
 * Sans ce port, toute règle temporelle (expiration d'une commande, fenêtre
 * horaire, cooldown d'une politique) devient intestable sans attendre.
 */
//gestion de l'heure
export interface Clock {
  now(): Date
}

//gestion de la date
export interface IdGenerator {
  generate(): string
}

/** Journalisation d'audit (TDR §II.5 « journalisation complète »). */
//gestion technique des audits
export interface AuditLogger {
  record(entry: {
    context: ExecutionContext
    action: string
    resourceType: string
    resourceId?: string
    before?: Record<string, unknown>
    after?: Record<string, unknown>
    metadata?: Record<string, unknown>
  }): Promise<void>
}

/**
 * Lecture des permissions d'un rôle.
 *
 * Déclaré en couche application pour que la présentation n'ait jamais à
 * toucher la base : l'implémentation Lucid vit dans `infrastructure/`.
 */
//lecture des permissions d'un user
export interface PermissionReader {
  /**
   * Permissions EFFECTIVES d'un compte : celles de son rôle, corrigées selon
   * son organisation (joker `*` réservé à la plateforme, accès plateforme des
   * rôles personnalisés SISBM — voir `effectivePermissions`).
   */
  readPermissions(roleId: string, organizationId: string): Promise<string[]>
}

// ---------------------------------------------------------------------------
// Outbox — consommation des événements de domaine
// ---------------------------------------------------------------------------

/** Message de `outbox_messages`, tel que le dispatcher le remet à un handler. */
export interface OutboxMessage {
  readonly id: string
  readonly topic: string
  readonly aggregateId: string | null
  readonly payload: Record<string, unknown>
  /** Tentatives déjà faites, celle-ci comprise. */
  readonly attempts: number
}

/**
 * `done`  : traité (ou volontairement ignoré) — le message est publié.
 * `retry` : échec passager — le message est remis en file avec un délai.
 * Une exception levée par le handler vaut `retry`.
 */
export type OutboxHandlingResult = { status: 'done' } | { status: 'retry'; reason: string }

/**
 * Consommateur d'événements. Un handler doit être IDEMPOTENT : la livraison
 * est « au moins une fois » (un worker peut tomber entre l'envoi et
 * l'acquittement). Les handlers SMS s'appuient pour cela sur
 * `notifications.dedup_key`.
 */
export interface OutboxHandler {
  readonly name: string
  readonly topics: readonly string[]
  handle(message: OutboxMessage): Promise<OutboxHandlingResult>
}

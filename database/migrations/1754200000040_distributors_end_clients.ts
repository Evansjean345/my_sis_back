import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * =========================================================================
 *  RÔLES ET DISTRIBUTEURS — révision des rôles de la plateforme
 * =========================================================================
 *
 * Trois rôles système, et seulement trois :
 *
 *   super_admin  SISBM, contrôle total (joker `*`) — inchangé ;
 *   end_client   le client final (ancien `admin`) — mêmes habilitations ;
 *   distributor  le distributeur (ancien `operator`) — souscrit lui-même une
 *                offre et crée les souscriptions de SES clients finaux
 *                (`distributor:*`, `subscription:*`, `user:*`, `audit:read`).
 *
 * Les rôles sont RENOMMÉS (même identifiant) : chaque compte garde son
 * `role_id`, les anciens administrateurs deviennent clients finaux et les
 * anciens opérateurs distributeurs, sans toucher à `users`.
 *
 * ① organizations.kind : platform | distributor | end_client.
 *    organizations.distributor_id : le distributeur d'un client final (facultatif ;
 *    absent = client direct de SISBM). Les pages d'un client final rattaché sont
 *    bornées par l'offre ACTIVE de son distributeur.
 * ② subscriptions.replaces_subscription_id : changement d'offre (Standard → Gold) :
 *    l'ancienne souscription se termine, la nouvelle la remplace.
 *    subscriptions.ended_reason : expired | replaced | cancelled.
 *    subscriptions.vehicle_group_id devient facultatif : la souscription d'un
 *    DISTRIBUTEUR couvre son compte (ses pages), pas une flotte.
 * ③ Double validation : plus aucune trace (migrations 016 et 035) — rien à faire ici.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.raw(`
      -- ---------------------------------------------------------------- ① rôles
      UPDATE roles
         SET code = 'end_client',
             name = 'Client final',
             description = 'Gestion complète du périmètre de son organisation (flottes, comptes, souscriptions)',
             updated_at = now()
       WHERE organization_id IS NULL AND code = 'admin';

      UPDATE roles
         SET code = 'distributor',
             name = 'Distributeur',
             description = 'Souscrit une offre et crée les souscriptions de ses clients finaux',
             permissions = ARRAY[
               'distributor:*', 'subscription:*', 'user:*', 'audit:read'
             ]::text[],
             updated_at = now()
       WHERE organization_id IS NULL AND code = 'operator';

      -- ---------------------------------------------------------------- organisations
      ALTER TABLE organizations
        ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'end_client',
        ADD COLUMN IF NOT EXISTS distributor_id uuid REFERENCES organizations (id) ON DELETE SET NULL;

      ALTER TABLE organizations
        DROP CONSTRAINT IF EXISTS ck_organizations_kind,
        ADD CONSTRAINT ck_organizations_kind
          CHECK (kind IN ('platform', 'distributor', 'end_client')),
        DROP CONSTRAINT IF EXISTS ck_organizations_distributor,
        ADD CONSTRAINT ck_organizations_distributor
          CHECK (distributor_id IS NULL OR (kind = 'end_client' AND distributor_id <> id));

      CREATE INDEX IF NOT EXISTS idx_organizations_distributor
        ON organizations (distributor_id) WHERE distributor_id IS NOT NULL AND deleted_at IS NULL;

      -- Organisation plateforme : celle des comptes super_admin.
      UPDATE organizations o SET kind = 'platform'
       WHERE EXISTS (
         SELECT 1 FROM users u JOIN roles r ON r.id = u.role_id
          WHERE u.organization_id = o.id AND r.code = 'super_admin' AND u.deleted_at IS NULL
       );

      -- Organisation dont TOUS les comptes sont distributeurs : un distributeur.
      UPDATE organizations o SET kind = 'distributor'
       WHERE o.kind = 'end_client'
         AND EXISTS (
           SELECT 1 FROM users u JOIN roles r ON r.id = u.role_id
            WHERE u.organization_id = o.id AND r.code = 'distributor' AND u.deleted_at IS NULL)
         AND NOT EXISTS (
           SELECT 1 FROM users u JOIN roles r ON r.id = u.role_id
            WHERE u.organization_id = o.id AND r.code <> 'distributor' AND u.deleted_at IS NULL);

      -- Un client final ne peut avoir pour distributeur qu'une organisation distributrice.
      CREATE OR REPLACE FUNCTION sisbm_check_organization_distributor() RETURNS trigger
      LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW.distributor_id IS NOT NULL AND NOT EXISTS (
          SELECT 1 FROM organizations d
           WHERE d.id = NEW.distributor_id AND d.kind = 'distributor' AND d.deleted_at IS NULL
        ) THEN
          RAISE EXCEPTION 'Le distributeur % n''est pas une organisation distributrice', NEW.distributor_id
            USING ERRCODE = '23514';
        END IF;
        RETURN NEW;
      END $$;
      DROP TRIGGER IF EXISTS trg_organizations_distributor ON organizations;
      CREATE TRIGGER trg_organizations_distributor
        BEFORE INSERT OR UPDATE OF distributor_id ON organizations
        FOR EACH ROW EXECUTE FUNCTION sisbm_check_organization_distributor();

      -- ---------------------------------------------------------------- ② souscriptions
      ALTER TABLE subscriptions
        ADD COLUMN IF NOT EXISTS replaces_subscription_id uuid REFERENCES subscriptions (id) ON DELETE SET NULL,
        ADD COLUMN IF NOT EXISTS ended_reason text,
        ALTER COLUMN vehicle_group_id DROP NOT NULL;

      ALTER TABLE subscriptions
        DROP CONSTRAINT IF EXISTS ck_subscriptions_ended_reason,
        ADD CONSTRAINT ck_subscriptions_ended_reason
          CHECK (ended_reason IS NULL OR (status = 'terminated'
                 AND ended_reason IN ('expired', 'replaced', 'cancelled')));

      -- Souscriptions déjà résiliées : résiliation volontaire.
      UPDATE subscriptions SET ended_reason = 'cancelled'
       WHERE status = 'terminated' AND ended_reason IS NULL;

      CREATE INDEX IF NOT EXISTS idx_subscriptions_end_date
        ON subscriptions (end_date) WHERE deleted_at IS NULL AND status IN ('active', 'suspended');
      -- Un distributeur a UNE souscription vivante (sans flotte) à la fois.
      CREATE UNIQUE INDEX IF NOT EXISTS uq_subscriptions_live_account
        ON subscriptions (organization_id)
        WHERE vehicle_group_id IS NULL AND deleted_at IS NULL AND status <> 'terminated';
      CREATE INDEX IF NOT EXISTS idx_subscriptions_replaces
        ON subscriptions (replaces_subscription_id) WHERE replaces_subscription_id IS NOT NULL;
    `)
  }

  async down() {
    this.schema.raw(`
      DROP INDEX IF EXISTS idx_subscriptions_replaces;
      DROP INDEX IF EXISTS uq_subscriptions_live_account;
      DROP INDEX IF EXISTS idx_subscriptions_end_date;
      ALTER TABLE subscriptions
        DROP CONSTRAINT IF EXISTS ck_subscriptions_ended_reason,
        DROP COLUMN IF EXISTS ended_reason,
        DROP COLUMN IF EXISTS replaces_subscription_id;
      -- vehicle_group_id reste facultatif : des souscriptions de distributeur peuvent exister.

      DROP TRIGGER IF EXISTS trg_organizations_distributor ON organizations;
      DROP FUNCTION IF EXISTS sisbm_check_organization_distributor();
      DROP INDEX IF EXISTS idx_organizations_distributor;
      ALTER TABLE organizations
        DROP CONSTRAINT IF EXISTS ck_organizations_distributor,
        DROP CONSTRAINT IF EXISTS ck_organizations_kind,
        DROP COLUMN IF EXISTS distributor_id,
        DROP COLUMN IF EXISTS kind;

      UPDATE roles SET code = 'operator', name = 'Opérateur',
             permissions = ARRAY['vehicle:read','device:read','geofence:read','alert:read',
                                 'incident:read','report:read','command:immobilize']::text[]
       WHERE organization_id IS NULL AND code = 'distributor';
      UPDATE roles SET code = 'admin', name = 'Administrateur'
       WHERE organization_id IS NULL AND code = 'end_client';
    `)
  }
}

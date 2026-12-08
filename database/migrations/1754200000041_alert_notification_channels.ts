import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * =========================================================================
 *  CANAUX DE NOTIFICATION DES ALERTES — push, e-mail, SMS
 * =========================================================================
 *
 * ① notification_channel_settings : UNE ligne par canal, réglée depuis le
 *    tableau de bord (page « Configuration des notifications »).
 *      push   Expo push notifications (application mobile)
 *      email  Brevo
 *      sms    Twilio (débite le solde SMS de la plateforme)
 *    Une alerte part sur chaque canal ACTIF dont le seuil de gravité est
 *    atteint (info < warning < critical).
 *    `recipients` : adresses e-mail (email) ou numéros E.164 (sms) de l'équipe
 *    SISBM ; inutilisé pour push (les jetons sont ceux des comptes).
 *    `notify_organization` : prévenir AUSSI l'organisation de l'alerte
 *    (contact et comptes propriétaires).
 *
 *    Démarrage : e-mail actif sur les alertes critiques (comportement
 *    d'avant : NOTIFY_CRITICAL_ALERT_EMAILS), SMS et push inactifs.
 *
 * ② push_tokens : jetons Expo (`ExponentPushToken[…]`) enregistrés par
 *    l'application mobile pour un compte. Un jeton refusé par Expo
 *    (`DeviceNotRegistered`) est supprimé à l'envoi.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.raw(`
      CREATE TABLE IF NOT EXISTS notification_channel_settings (
        channel              text PRIMARY KEY,
        enabled              boolean NOT NULL DEFAULT false,
        min_severity         text NOT NULL DEFAULT 'critical',
        recipients           text[] NOT NULL DEFAULT '{}',
        notify_organization  boolean NOT NULL DEFAULT false,
        updated_by           uuid REFERENCES users (id) ON DELETE SET NULL,
        updated_at           timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT ck_ncs_channel  CHECK (channel IN ('push', 'email', 'sms')),
        CONSTRAINT ck_ncs_severity CHECK (min_severity IN ('info', 'warning', 'critical')),
        CONSTRAINT ck_ncs_recipients CHECK (cardinality(recipients) <= 20)
      );

      INSERT INTO notification_channel_settings (channel, enabled, min_severity)
      VALUES ('push', false, 'critical'), ('email', true, 'critical'), ('sms', false, 'critical')
      ON CONFLICT (channel) DO NOTHING;

      CREATE TABLE IF NOT EXISTS push_tokens (
        id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id       uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
        token         text NOT NULL,
        platform      text,
        device_name   text,
        created_at    timestamptz NOT NULL DEFAULT now(),
        last_seen_at  timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT uq_push_tokens_token UNIQUE (token),
        CONSTRAINT ck_push_tokens_platform CHECK (platform IS NULL OR platform IN ('ios', 'android', 'web')),
        CONSTRAINT ck_push_tokens_format CHECK (token ~ '^(ExponentPushToken|ExpoPushToken)\\[[A-Za-z0-9_-]+\\]$')
      );
      CREATE INDEX IF NOT EXISTS idx_push_tokens_user ON push_tokens (user_id);
    `)
  }

  async down() {
    this.schema.raw(`
      DROP TABLE IF EXISTS push_tokens;
      DROP TABLE IF EXISTS notification_channel_settings;
    `)
  }
}

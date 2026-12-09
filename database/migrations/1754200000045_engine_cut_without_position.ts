import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * =========================================================================
 *  IMMOBILISATION — aucune position exigée
 * =========================================================================
 *
 * Une coupure moteur ne demande plus de position : sans vitesse connue
 * (aucune position reçue), la commande est créée et envoyée, avec
 * `speed_at_request_kph` à NULL. Le garde-fou CM-07 reste entier quand la
 * vitesse est connue : jamais de coupure au-dessus du seuil de sécurité.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.raw(`
      ALTER TABLE device_commands DROP CONSTRAINT IF EXISTS ck_device_commands_speed_guard;
      ALTER TABLE device_commands
        ADD CONSTRAINT ck_device_commands_speed_guard CHECK (
          command_type <> 'engine_cut'
          OR status IN ('cancelled','expired')
          OR speed_at_request_kph IS NULL
          OR speed_at_request_kph <= safety_speed_limit_kph
        );
    `)
  }

  async down() {
    // NOT VALID : les coupures déjà envoyées sans vitesse connue restent en base.
    this.schema.raw(`
      ALTER TABLE device_commands DROP CONSTRAINT IF EXISTS ck_device_commands_speed_guard;
      ALTER TABLE device_commands
        ADD CONSTRAINT ck_device_commands_speed_guard CHECK (
          command_type <> 'engine_cut'
          OR status IN ('cancelled','expired')
          OR (speed_at_request_kph IS NOT NULL AND speed_at_request_kph <= safety_speed_limit_kph)
        ) NOT VALID;
    `)
  }
}

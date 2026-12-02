import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * =========================================================================
 *  INCIDENTS — déclaration pour le compte d'un client
 * =========================================================================
 *
 * Le super administrateur déclare, depuis l'espace client, un incident au nom
 * d'un client : la nature du constat et le déclarant sont gardés avec le
 * dossier. Les trois colonnes sont renseignées ensemble ou pas du tout
 * (dossier ouvert par l'exploitant ou par la chaîne événement → incident).
 *
 * Natures : `code_legacy/incident/incident_declarations.ts`.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.raw(`
      ALTER TABLE incidents
        ADD COLUMN IF NOT EXISTS declaration_nature text,
        ADD COLUMN IF NOT EXISTS reporter_name text,
        ADD COLUMN IF NOT EXISTS reporter_contact text;

      ALTER TABLE incidents
        DROP CONSTRAINT IF EXISTS ck_incidents_declaration_nature,
        ADD CONSTRAINT ck_incidents_declaration_nature CHECK (
          declaration_nature IS NULL OR declaration_nature IN (
            'vehicle_not_visible', 'data_not_updated', 'incorrect_position',
            'remote_command_failed', 'starting_difficulty', 'possible_damage', 'other'
          )
        ),
        DROP CONSTRAINT IF EXISTS ck_incidents_declaration,
        ADD CONSTRAINT ck_incidents_declaration CHECK (
          (declaration_nature IS NULL) = (reporter_name IS NULL)
          AND (declaration_nature IS NULL) = (reporter_contact IS NULL)
        );

      CREATE INDEX IF NOT EXISTS idx_incidents_declarations
        ON incidents (organization_id, opened_at DESC)
        WHERE declaration_nature IS NOT NULL;
    `)
  }

  async down() {
    this.schema.raw(`
      DROP INDEX IF EXISTS idx_incidents_declarations;
      ALTER TABLE incidents
        DROP CONSTRAINT IF EXISTS ck_incidents_declaration,
        DROP CONSTRAINT IF EXISTS ck_incidents_declaration_nature,
        DROP COLUMN IF EXISTS reporter_contact,
        DROP COLUMN IF EXISTS reporter_name,
        DROP COLUMN IF EXISTS declaration_nature;
    `)
  }
}

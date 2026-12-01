import { BaseCommand, flags } from '@adonisjs/core/ace'
import type { CommandOptions } from '@adonisjs/core/types/ace'

/**
 * =========================================================================
 *  node ace sisbm:ingest:history — RATTRAPAGE DEPUIS L'HISTORIQUE FLESPI
 * =========================================================================
 *
 * Rejoue les trames d'une période à partir de l'historique des devices
 * flespi (`GET /gw/devices/{id}/messages`), par la MÊME ingestion que
 * `sisbm:ingest` : positions, trajets, présence, événements → alertes →
 * incidents.
 *
 * Usage typique : des trames mises en quarantaine par MQTT (acquittées, donc
 * plus jamais renvoyées par le broker) — par exemple le 1er décembre 2026,
 * faute de partition mensuelle :
 *
 *   node ace sisbm:ingest:history --from=2026-12-01T00:00:00Z
 *   node ace sisbm:ingest:history --from=2026-12-01 --to=2026-12-01T14:00:00Z --device=9459952
 *
 * Idempotent : une trame déjà enregistrée est ignorée (`ON CONFLICT`), un
 * événement déjà constaté n'est pas recréé. Les partitions manquantes sont
 * créées au passage.
 */
export default class IngestHistory extends BaseCommand {
  static commandName = 'sisbm:ingest:history'
  static description =
    'Rejoue une période depuis l’historique flespi (rattrapage des trames perdues)'
  static options: CommandOptions = { startApp: true }

  @flags.string({ description: 'Début (ISO 8601), obligatoire' })
  declare from: string

  @flags.string({ description: 'Fin (ISO 8601), défaut : maintenant' })
  declare to: string

  @flags.number({ description: 'Un seul device flespi (device.id)' })
  declare device: number

  async run() {
    const debut = this.from ? new Date(this.from) : null
    const fin = this.to ? new Date(this.to) : new Date()
    if (!debut || Number.isNaN(debut.getTime()) || Number.isNaN(fin.getTime()) || debut >= fin) {
      this.logger.error('--from est obligatoire (ISO 8601) et doit précéder --to')
      this.exitCode = 1
      return
    }

    const { default: db } = await import('@adonisjs/lucid/services/db')
    const { default: sisbmConfig } = await import('#config/sisbm')
    const { FlespiClient } = await import('#infrastructure/gateways/flespi/flespi_client')
    const { FlespiDeviceGateway } =
      await import('#infrastructure/gateways/flespi/flespi_device_gateway')
    const { FlespiFrameParser } =
      await import('#infrastructure/gateways/flespi/flespi_frame_parser')
    const { IngestTelemetryFrames } =
      await import('#application/telemetry/use_cases/ingest_telemetry_frames')
    const { LucidUnitOfWork } = await import('#infrastructure/persistence/unit_of_work')
    const {
      LucidPositionRepository,
      LucidVehicleLastPositionRepository,
      LucidIngestMessageRepository,
      LucidDevicePresenceRepository,
    } = await import('#infrastructure/persistence/repositories/telemetry_repositories')
    const { LucidTripRepository } =
      await import('#infrastructure/persistence/repositories/trip_repository')
    const { CachedDeviceResolver } =
      await import('#infrastructure/persistence/readers/device_resolver')
    const { SystemClock } = await import('#infrastructure/services/clock')
    const { UuidGenerator } = await import('#infrastructure/services/id_generator')
    const { DetectTrackerEvents } =
      await import('#application/event/use_cases/detect_tracker_events')
    const { ensureMonthlyPartitions, repairMissingPartition } =
      await import('#infrastructure/persistence/partition_maintenance')

    // Partitions de toute la période (et au-delà) avant d'écrire quoi que ce soit.
    const mois =
      (fin.getUTCFullYear() - debut.getUTCFullYear()) * 12 + fin.getUTCMonth() - debut.getUTCMonth()
    const creees = await ensureMonthlyPartitions({
      from: debut,
      monthsBack: 1,
      monthsAhead: mois + 1,
    })
    if (creees.length) this.logger.info(`partitions créées : ${creees.join(', ')}`)

    const gateway = new FlespiDeviceGateway(
      new FlespiClient({
        token: sisbmConfig.flespi.token,
        baseUrl: sisbmConfig.flespi.baseUrl,
        timeoutMs: sisbmConfig.flespi.timeoutMs,
      })
    )
    const parser = new FlespiFrameParser()
    const journal = new LucidIngestMessageRepository()
    const ingestion = new IngestTelemetryFrames(
      new LucidUnitOfWork(),
      journal,
      new LucidPositionRepository(),
      new LucidVehicleLastPositionRepository(),
      new LucidTripRepository(),
      new CachedDeviceResolver(),
      // Rattrapage : rien n'est diffusé en direct (les tableaux de bord relisent).
      { publishPosition: async () => {} },
      new SystemClock(),
      new UuidGenerator(),
      {
        maxHdop: sisbmConfig.ingestion.maxHdop,
        minSatellites: sisbmConfig.ingestion.minSatellites,
        maxPlausibleSpeedKph: sisbmConfig.ingestion.maxPlausibleSpeedKph,
        maxClockSkewSeconds: 300,
        backlogThresholdSeconds: sisbmConfig.ingestion.backlogThresholdSeconds,
        tripIdleTimeoutSeconds: sisbmConfig.trips.idleTimeoutSeconds,
        tripMaxDurationHours: sisbmConfig.trips.maxDurationHours,
        tripMinDistanceMeters: sisbmConfig.trips.minDistanceMeters,
        idleSpeedThresholdKph: 3,
      },
      new LucidDevicePresenceRepository(),
      await this.app.container.make(DetectTrackerEvents)
    )

    // Devices flespi connus de la plateforme.
    const devices = await db
      .from('devices')
      .whereNull('deleted_at')
      .whereNotNull('flespi_device_id')
      .if(Boolean(this.device), (q) => q.where('flespi_device_id', this.device))
      .select('flespi_device_id', 'imei', 'flespi_ident')
    if (devices.length === 0) {
      this.logger.warning('aucun device flespi correspondant')
      return
    }

    const lot = 1000
    let total = 0
    let persistees = 0
    let doublons = 0
    for (const d of devices) {
      const id = Number(d.flespi_device_id)
      let curseur = Math.floor(debut.getTime() / 1000)
      const borne = Math.floor(fin.getTime() / 1000)
      let duDevice = 0
      while (curseur <= borne) {
        const messages = await gateway.messages(id, { from: curseur, to: borne, count: lot })
        if (messages.length === 0) break

        const frames = parser.parse(JSON.stringify(messages))
        // Durabilité d'abord, comme en direct : le journal des trames brutes.
        for (const f of frames) {
          const ligne = {
            source: 'flespi',
            externalId: f.externalId,
            deviceIdent: f.ident,
            deviceId: null,
            payload: f.raw,
            receivedAt: f.receivedAt,
          }
          try {
            await journal.record(ligne)
          } catch (err) {
            if (!(await repairMissingPartition(err))) throw err
            await journal.record(ligne)
          }
        }
        const r = await ingestion.execute({ frames }).catch(async (err) => {
          if (!(await repairMissingPartition(err))) throw err
          return ingestion.execute({ frames })
        })
        if (r.ok) {
          persistees += r.value.persisted
          doublons += r.value.duplicates
        } else {
          this.logger.error(`device ${id} : ${r.error.code} — ${r.error.message}`)
        }

        duDevice += messages.length
        const dernier = Math.max(...messages.map((m) => Number(m.timestamp ?? 0)))
        if (messages.length < lot || !Number.isFinite(dernier) || dernier <= 0) break
        curseur = Math.floor(dernier) + 1
      }
      total += duDevice
      this.logger.info(`device ${id} (${d.flespi_ident ?? d.imei}) : ${duDevice} trame(s) relue(s)`)
    }
    this.logger.success(
      `${total} trame(s) relue(s) · ${persistees} position(s) enregistrée(s) · ${doublons} déjà connue(s)`
    )
  }
}

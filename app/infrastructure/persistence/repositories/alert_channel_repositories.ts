import db from '@adonisjs/lucid/services/db'
import type {
  AlertChannelSettingsRepository,
  PushTokenRecord,
  PushTokenRepository,
} from '#application/notification/ports'
import type {
  AlertChannel,
  AlertChannelPatch,
  AlertChannelSetting,
  AlertSeverity,
  PushPlatform,
} from '#domain/notification/code_legacy/alert/alert_channels'
import { ALERT_CHANNELS } from '#domain/notification/code_legacy/alert/alert_channels'

interface SettingRow {
  channel: AlertChannel
  enabled: boolean
  min_severity: AlertSeverity
  recipients: string[] | null
  notify_organization: boolean
  updated_by: string | null
  updated_at: Date | string
}

const versReglage = (r: SettingRow): AlertChannelSetting => ({
  channel: r.channel,
  enabled: r.enabled,
  minSeverity: r.min_severity,
  recipients: r.recipients ?? [],
  notifyOrganization: r.notify_organization,
  updatedBy: r.updated_by,
  updatedAt: new Date(r.updated_at),
})

/** Réglages des canaux d'alerte (`notification_channel_settings`, migration 041). */
export class LucidAlertChannelSettings implements AlertChannelSettingsRepository {
  async list(): Promise<AlertChannelSetting[]> {
    const lignes: SettingRow[] = await db.from('notification_channel_settings').select('*')
    // Ordre d'affichage fixe : push, e-mail, SMS.
    return ALERT_CHANNELS.map((c) => lignes.find((l) => l.channel === c))
      .filter((l): l is SettingRow => Boolean(l))
      .map(versReglage)
  }

  async update(
    channel: AlertChannel,
    patch: AlertChannelPatch,
    actorId: string | null
  ): Promise<AlertChannelSetting> {
    const lignes: SettingRow[] = await db
      .table('notification_channel_settings')
      .insert({
        channel,
        enabled: patch.enabled ?? false,
        min_severity: patch.minSeverity ?? 'critical',
        recipients: patch.recipients ?? [],
        notify_organization: patch.notifyOrganization ?? false,
        updated_by: actorId,
      })
      .onConflict('channel')
      .merge({
        ...(patch.enabled !== undefined ? { enabled: patch.enabled } : {}),
        ...(patch.minSeverity !== undefined ? { min_severity: patch.minSeverity } : {}),
        ...(patch.recipients !== undefined ? { recipients: patch.recipients } : {}),
        ...(patch.notifyOrganization !== undefined
          ? { notify_organization: patch.notifyOrganization }
          : {}),
        updated_by: actorId,
        updated_at: db.raw('now()'),
      })
      .returning('*')
    return versReglage(lignes[0])
  }
}

/** Jetons Expo des comptes (`push_tokens`, migration 041). */
export class LucidPushTokenRepository implements PushTokenRepository {
  async register(entry: {
    userId: string
    token: string
    platform: PushPlatform | null
    deviceName: string | null
  }): Promise<void> {
    // Un appareil change de compte : le jeton suit le dernier compte connecté.
    await db
      .table('push_tokens')
      .insert({
        user_id: entry.userId,
        token: entry.token,
        platform: entry.platform,
        device_name: entry.deviceName,
      })
      .onConflict('token')
      .merge({
        user_id: entry.userId,
        platform: entry.platform,
        device_name: entry.deviceName,
        last_seen_at: db.raw('now()'),
      })
  }

  async remove(userId: string, token: string): Promise<boolean> {
    const n = await db.from('push_tokens').where({ user_id: userId, token }).delete()
    return Number(Array.isArray(n) ? n[0] : n) > 0
  }

  async forget(token: string): Promise<void> {
    await db.from('push_tokens').where('token', token).delete()
  }

  async ofOrganizations(organizationIds: readonly string[]): Promise<PushTokenRecord[]> {
    if (organizationIds.length === 0) return []
    const lignes: { token: string; user_id: string }[] = await db
      .from('push_tokens as t')
      .join('users as u', 'u.id', 't.user_id')
      .whereIn('u.organization_id', [...organizationIds])
      .whereNull('u.deleted_at')
      .where('u.status', 'active')
      .select('t.token', 't.user_id')
    return lignes.map((l) => ({ token: l.token, userId: l.user_id }))
  }

  async ofUser(userId: string): Promise<PushTokenRecord[]> {
    const lignes: { token: string }[] = await db
      .from('push_tokens')
      .where('user_id', userId)
      .select('token')
    return lignes.map((l) => ({ token: l.token, userId }))
  }

  async count(): Promise<number> {
    const r = await db.from('push_tokens').count('* as total').first()
    return Number(r?.total ?? 0)
  }
}

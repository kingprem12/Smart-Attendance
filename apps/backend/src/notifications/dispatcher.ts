import { readFileSync } from 'node:fs'
import { cert, getApps, initializeApp, type App } from 'firebase-admin/app'
import { getMessaging } from 'firebase-admin/messaging'
import { prisma } from '../database/prisma.js'
import { logger } from '../common/logger.js'
import { env } from '../config/env.js'
import type { NotifyInput } from './notification.service.js'

/**
 * Push delivery via Firebase Cloud Messaging (TECH_STACK §18, §55).
 *
 * The stored Notification row is the record of truth (PRD §88) and the app
 * reads its history from the API, so a push is a prompt to look — never the
 * only copy. Nothing here throws: a failed push must not roll back the leave
 * approval that triggered it.
 */

/** Set to the Firebase service account JSON, or a path to it. A secret. */
const serviceAccountJson = () => env.FCM_SERVICE_ACCOUNT_JSON

let app: App | null = null
let initialisationFailed = false

const firebase = (): App | null => {
  if (app) return app
  if (initialisationFailed) return null

  const raw = serviceAccountJson()
  if (!raw) return null

  try {
    // Accepts the JSON itself or a path to it, because a multi-line private
    // key is awkward in some environment managers and a path is not.
    const credentials = raw.trimStart().startsWith('{')
      ? JSON.parse(raw)
      : JSON.parse(readFileSync(raw, 'utf8'))

    app = getApps().length ? getApps()[0]! : initializeApp({ credential: cert(credentials) })
    return app
  } catch (error) {
    // Logged once rather than on every notification: a malformed credential
    // does not fix itself, and repeating it would bury everything else.
    initialisationFailed = true
    logger.error({ err: error }, 'FCM credentials could not be read; push is disabled')
    return null
  }
}

/**
 * FCM reports a token as unregistered once the app is uninstalled or the token
 * is replaced. Keeping those forever means every future send retries a device
 * that no longer exists, so they are removed as they are discovered.
 */
const DEAD_TOKEN_CODES = new Set([
  'messaging/registration-token-not-registered',
  'messaging/invalid-registration-token',
  'messaging/invalid-argument',
])

export const dispatchPush = async (employeeId: string, input: NotifyInput) => {
  const instance = firebase()
  if (!instance) {
    logger.debug({ employeeId, type: input.type }, 'Push skipped: FCM not configured')
    return { delivered: 0, skipped: true }
  }

  const devices = await prisma.deviceToken.findMany({
    where: { employeeId },
    select: { id: true, token: true },
  })
  if (devices.length === 0) return { delivered: 0, skipped: false }

  try {
    const response = await getMessaging(instance).sendEachForMulticast({
      tokens: devices.map((d) => d.token),
      notification: { title: input.title, body: input.body },
      // Strings only — FCM rejects other types. The app uses this to open the
      // right screen rather than the notification list.
      data: {
        type: input.type,
        ...(input.payload && typeof input.payload === 'object' && !Array.isArray(input.payload)
          ? Object.fromEntries(
              Object.entries(input.payload).map(([key, value]) => [key, String(value)]),
            )
          : {}),
      },
    })

    const dead = response.responses
      .map((result, index) => ({ result, device: devices[index]! }))
      .filter(({ result }) => result.error && DEAD_TOKEN_CODES.has(result.error.code))
      .map(({ device }) => device.id)

    if (dead.length) {
      await prisma.deviceToken.deleteMany({ where: { id: { in: dead } } })
      logger.info({ employeeId, removed: dead.length }, 'Removed stale device tokens')
    }

    /**
     * A rejection that is NOT a dead token — a revoked credential, a quota
     * refusal, an APNs configuration problem.
     *
     * This is the case that used to disappear. `sendEachForMulticast` reports
     * per-token failures in its RESULT rather than by throwing, so nothing
     * reached the catch below and nothing was logged; the counts were computed
     * and then returned into a caller that ignores them. Verifying a
     * credential rotation meant querying FCM by hand, because the logs could
     * not distinguish "delivered to every device" from "rejected by every
     * device".
     *
     * Error codes only. A device token identifies a person's handset, and this
     * line would otherwise put a stream of them in the log.
     */
    const unexplained = response.responses.filter(
      (result) => result.error && !DEAD_TOKEN_CODES.has(result.error.code),
    )
    if (unexplained.length) {
      logger.warn(
        {
          employeeId,
          type: input.type,
          failed: unexplained.length,
          of: devices.length,
          codes: [...new Set(unexplained.map((r) => r.error!.code))],
        },
        'Push rejected for some devices',
      )
    }

    // One line per dispatch, so "did it actually go out?" is answerable from
    // the log rather than only from FCM.
    logger.info(
      {
        employeeId,
        type: input.type,
        delivered: response.successCount,
        failed: response.failureCount,
        devices: devices.length,
      },
      'Push dispatched',
    )

    return { delivered: response.successCount, skipped: false }
  } catch (error) {
    // A push that fails must not fail the action that produced it.
    logger.error({ err: error, employeeId, type: input.type }, 'Push delivery failed')
    return { delivered: 0, skipped: false }
  }
}

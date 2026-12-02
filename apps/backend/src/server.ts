import { createApp } from './app.js'
import { env } from './config/env.js'
import { logger } from './common/logger.js'
import { prisma } from './database/prisma.js'
import { startScheduler } from './scheduler/index.js'
import { closeJobLocks } from './scheduler/lock.js'

const app = createApp()
const server = app.listen(env.PORT, () => {
  logger.info({ port: env.PORT, env: env.NODE_ENV }, 'DENDO PEOPLE API listening')
})

// In-process scheduler (D16). Safe to run on every instance: each job takes a
// Postgres advisory lock, so only one instance executes a given run.
const scheduledTasks = startScheduler()

const shutdown = async (signal: string) => {
  logger.info({ signal }, 'Shutting down')
  for (const task of scheduledTasks) task.stop()
  server.close()
  await closeJobLocks()
  await prisma.$disconnect()
  process.exit(0)
}

process.on('SIGTERM', () => void shutdown('SIGTERM'))
process.on('SIGINT', () => void shutdown('SIGINT'))

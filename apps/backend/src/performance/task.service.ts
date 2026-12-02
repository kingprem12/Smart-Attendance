import type { Prisma, TaskStatus } from '@prisma/client'
import { prisma } from '../database/prisma.js'
import { conflict, forbidden, notFound } from '../common/errors.js'
import { recordAudit } from '../audit/audit.service.js'
import { dateOnlyString, toDateOnly } from '../common/time.js'
import { paginate, skipTake } from '../common/pagination.js'
import { isOrgWide } from '../middleware/authorize.js'
import type { AuthSubject } from '../middleware/authenticate.js'
import { notifyEmployee } from '../notifications/notification.service.js'

const taskInclude = {
  subtasks: { orderBy: { createdAt: 'asc' } },
  timeEntries: { orderBy: { workDate: 'asc' } },
  reviews: { orderBy: { createdAt: 'asc' }, include: { admin: { select: { name: true } } } },
} satisfies Prisma.TaskInclude

type TaskRow = Prisma.TaskGetPayload<{ include: typeof taskInclude }>

const view = (task: TaskRow) => ({
  id: task.id,
  employeeId: task.employeeId,
  title: task.title,
  description: task.description,
  status: task.status,
  startDate: task.startDate ? dateOnlyString(task.startDate) : null,
  dueDate: task.dueDate ? dateOnlyString(task.dueDate) : null,
  isLocked: task.isLocked,
  lockedAt: task.lockedAt,
  completedAt: task.completedAt,
  createdAt: task.createdAt,
  // Multi-day effort rolled up, while the task stays a single logical item
  // (PRD §72).
  totalMinutes: task.timeEntries.reduce((sum, e) => sum + e.minutes, 0),
  subtasks: task.subtasks.map((s) => ({ id: s.id, title: s.title, status: s.status })),
  timeEntries: task.timeEntries.map((e) => ({
    id: e.id,
    workDate: dateOnlyString(e.workDate),
    minutes: e.minutes,
    note: e.note,
  })),
  reviews: task.reviews.map((r) => ({
    id: r.id,
    adminId: r.adminId,
    adminName: r.admin.name,
    feedback: r.feedback,
    createdAt: r.createdAt,
  })),
})

/**
 * Department scope as a query fragment (PRD §75, §107).
 *
 * Performance review is the ONE write a Department Admin has (PRD §24), so this
 * is the module where their scope matters most.
 */
const scopeWhere = (subject: AuthSubject, departmentId?: string): Prisma.TaskWhereInput => {
  if (subject.type === 'EMPLOYEE') return { employeeId: subject.id }
  if (isOrgWide(subject)) {
    return departmentId
      ? { employee: { departmentHistory: { some: { departmentId, effectiveTo: null } } } }
      : {}
  }
  if (subject.role === 'DEPARTMENT_ADMIN') {
    if (!subject.departmentId) throw forbidden('NO_DEPARTMENT_SCOPE', 'No department assigned.')
    return {
      employee: {
        departmentHistory: { some: { departmentId: subject.departmentId, effectiveTo: null } },
      },
    }
  }
  throw forbidden()
}

/**
 * Loads a task the caller may WRITE to.
 *
 * Employees own their tasks until an admin reviews one, at which point it locks
 * (PRD §74). The employee keeps read access to the task and its feedback — only
 * modification stops.
 */
const loadOwnEditableTask = async (employeeId: string, taskId: string) => {
  const task = await prisma.task.findUnique({ where: { id: taskId } })
  if (!task) throw notFound('TASK_NOT_FOUND', 'Task not found.')
  if (task.employeeId !== employeeId) throw forbidden()
  if (task.isLocked) {
    throw conflict(
      'TASK_LOCKED',
      'This task has been reviewed and can no longer be edited. You can still view it and its feedback.',
    )
  }
  return task
}

export const listTasks = async (
  subject: AuthSubject,
  query: { page: number; pageSize: number; employeeId?: string; status?: TaskStatus; departmentId?: string },
) => {
  const where: Prisma.TaskWhereInput = {
    ...scopeWhere(subject, query.departmentId),
    ...(subject.type === 'ADMIN' && query.employeeId ? { employeeId: query.employeeId } : {}),
    ...(query.status ? { status: query.status } : {}),
  }
  const [rows, total] = await Promise.all([
    prisma.task.findMany({
      where, include: taskInclude, orderBy: { createdAt: 'desc' },
      ...skipTake(query.page, query.pageSize),
    }),
    prisma.task.count({ where }),
  ])
  return paginate(rows.map(view), total, query.page, query.pageSize)
}

export const getTask = async (subject: AuthSubject, taskId: string) => {
  const task = await prisma.task.findFirst({
    where: { id: taskId, ...scopeWhere(subject) },
    include: taskInclude,
  })
  if (!task) throw notFound('TASK_NOT_FOUND', 'Task not found.')
  return view(task)
}

/** Employee-created only (PRD §68) — admins have no task-creation endpoint. */
export const createTask = async (
  employeeId: string,
  input: { title: string; description?: string; startDate?: string; dueDate?: string },
) => {
  const created = await prisma.task.create({
    data: {
      employeeId,
      title: input.title,
      description: input.description ?? null,
      startDate: input.startDate ? toDateOnly(input.startDate) : null,
      dueDate: input.dueDate ? toDateOnly(input.dueDate) : null,
    },
    include: taskInclude,
  })
  return view(created)
}

export const updateTask = async (
  employeeId: string,
  taskId: string,
  input: { title?: string; description?: string; status?: TaskStatus; dueDate?: string },
) => {
  await loadOwnEditableTask(employeeId, taskId)
  const updated = await prisma.task.update({
    where: { id: taskId },
    data: {
      ...(input.title ? { title: input.title } : {}),
      ...(input.description !== undefined ? { description: input.description } : {}),
      ...(input.status ? { status: input.status } : {}),
      ...(input.dueDate ? { dueDate: toDateOnly(input.dueDate) } : {}),
      // Completion is a timestamp, not just a status, so "when did this finish"
      // survives a later status change.
      ...(input.status === 'COMPLETED' ? { completedAt: new Date() } : {}),
      ...(input.status && input.status !== 'COMPLETED' ? { completedAt: null } : {}),
    },
    include: taskInclude,
  })
  return view(updated)
}

export const addSubtask = async (employeeId: string, taskId: string, title: string) => {
  await loadOwnEditableTask(employeeId, taskId)
  const created = await prisma.subtask.create({ data: { taskId, title } })
  return { id: created.id, title: created.title, status: created.status }
}

export const updateSubtask = async (
  employeeId: string,
  taskId: string,
  subtaskId: string,
  status: TaskStatus,
) => {
  // Nested under its task rather than addressed globally: it keeps the URL
  // unambiguous against /tasks/{taskId}/subtasks, and makes the ownership
  // check explicit instead of inferred from the subtask row.
  const subtask = await prisma.subtask.findFirst({ where: { id: subtaskId, taskId } })
  if (!subtask) throw notFound('SUBTASK_NOT_FOUND', 'Subtask not found.')
  // Locking cascades: a locked task's subtasks are locked with it.
  await loadOwnEditableTask(employeeId, taskId)
  const updated = await prisma.subtask.update({ where: { id: subtaskId }, data: { status } })
  return { id: updated.id, title: updated.title, status: updated.status }
}

/**
 * Hours spent, attributed to a work date (PRD §71, §72).
 *
 * Per-day entries are what let a task span days while remaining ONE logical
 * task rather than a new task each morning.
 */
export const addTimeEntry = async (
  employeeId: string,
  taskId: string,
  input: { workDate: string; minutes: number; note?: string },
) => {
  await loadOwnEditableTask(employeeId, taskId)
  const created = await prisma.taskTimeEntry.create({
    data: {
      taskId,
      workDate: toDateOnly(input.workDate),
      minutes: input.minutes,
      note: input.note ?? null,
    },
  })
  return {
    id: created.id,
    workDate: dateOnlyString(created.workDate),
    minutes: created.minutes,
    note: created.note,
  }
}

/**
 * Admin review (PRD §73, §74).
 *
 * The FIRST review locks the task, in the same transaction as the review is
 * written — otherwise an employee could edit between the two writes and the
 * feedback would describe work that no longer exists.
 *
 * Later reviews append; the task stays locked. Reviews accumulate as history
 * rather than replacing one another.
 */
export const reviewTask = async (subject: AuthSubject, taskId: string, feedback: string) => {
  const task = await prisma.task.findFirst({
    where: { id: taskId, ...scopeWhere(subject) },
  })
  if (!task) throw notFound('TASK_NOT_FOUND', 'Task not found.')

  return prisma.$transaction(async (tx) => {
    const review = await tx.taskReview.create({
      data: { taskId, adminId: subject.id, feedback },
      include: { admin: { select: { name: true } } },
    })
    if (!task.isLocked) {
      await tx.task.update({ where: { id: taskId }, data: { isLocked: true, lockedAt: new Date() } })
    }
    await notifyEmployee(
      task.employeeId,
      {
        type: 'PERFORMANCE_FEEDBACK',
        title: 'Your task was reviewed',
        body: `Feedback on "${task.title}". The task is now locked for editing.`,
        payload: { entity: 'Task', id: taskId },
      },
      tx,
    )
    await recordAudit(
      subject,
      {
        action: 'task.review',
        entityType: 'Task',
        entityId: taskId,
        afterData: { locked: true, employeeId: task.employeeId } as Prisma.InputJsonValue,
      },
      tx,
    )
    return {
      id: review.id,
      adminId: review.adminId,
      adminName: review.admin.name,
      feedback: review.feedback,
      createdAt: review.createdAt,
    }
  })
}

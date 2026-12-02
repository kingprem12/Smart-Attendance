/**
 * Performance tracker (PRD §68–§75).
 *
 * The rule with teeth is §74: once an admin reviews a task it locks for the
 * employee. Everything else is ordinary CRUD around that.
 */
import request from 'supertest'
import bcrypt from 'bcryptjs'
import { createApp } from '../src/app.js'
import { prisma, resetDatabase, nextEmployeeCode } from './helpers/db.js'

const app = createApp()
const api = '/api/v1'
const PASSWORD = 'TestPass@123'
const auth = (t: string) => ({ Authorization: `Bearer ${t}` })

let techEmployee = ''
let empToken = ''
let otherToken = ''
let hrToken = ''
let deptToken = ''
let otherDeptToken = ''

const login = async (kind: 'admin' | 'employee', email: string) =>
  (await request(app).post(`${api}/auth/${kind}/login`).send({ email, password: PASSWORD }))
    .body.accessToken as string

beforeAll(async () => {
  await resetDatabase()
  const passwordHash = await bcrypt.hash(PASSWORD, 10)
  const tech = await prisma.department.create({ data: { name: 'Tech' } })
  const sales = await prisma.department.create({ data: { name: 'Sales' } })

  await prisma.admin.createMany({
    data: [
      { name: 'HR', email: 'hr@test.local', passwordHash, role: 'HR_ADMIN' },
      { name: 'TechDA', email: 'techda@test.local', passwordHash, role: 'DEPARTMENT_ADMIN', departmentId: tech.id },
      { name: 'SalesDA', email: 'salesda@test.local', passwordHash, role: 'DEPARTMENT_ADMIN', departmentId: sales.id },
    ],
  })

  const mk = async (email: string, deptId: string) =>
    (await prisma.employee.create({
      data: {
        employeeCode: await nextEmployeeCode(),
        firstName: 'E', lastName: 'X', email, passwordHash,
        joiningDate: new Date('2026-01-01'),
        departmentHistory: { create: { departmentId: deptId, effectiveFrom: new Date('2026-01-01') } },
      },
    })).id

  techEmployee = await mk('emp@test.local', tech.id)
  await mk('other@test.local', sales.id)

  empToken = await login('employee', 'emp@test.local')
  otherToken = await login('employee', 'other@test.local')
  hrToken = await login('admin', 'hr@test.local')
  deptToken = await login('admin', 'techda@test.local')
  otherDeptToken = await login('admin', 'salesda@test.local')
})

afterAll(async () => {
  await prisma.$disconnect()
})

afterEach(async () => {
  await prisma.task.deleteMany({})
})

const createTask = (token = empToken, body: Record<string, unknown> = {}) =>
  request(app).post(`${api}/tasks`).set(auth(token))
    .send({ title: 'Build the thing', ...body })

describe('Task creation is the employee’s (PRD §68)', () => {
  it('lets an employee create a task', async () => {
    const res = await createTask()
    expect(res.status).toBe(201)
    expect(res.body.status).toBe('TODO')
    expect(res.body.isLocked).toBe(false)
  })

  // The admin Performance page shows when a task was entered (2026-10-10).
  it('reports when the task was created, on the task and in the list', async () => {
    const before = Date.now()
    const res = await createTask()
    const created = new Date(res.body.createdAt).getTime()
    expect(created).toBeGreaterThanOrEqual(before - 1000)
    expect(created).toBeLessThanOrEqual(Date.now() + 1000)

    const list = await request(app).get(`${api}/tasks`).set(auth(hrToken))
    const row = list.body.data.find((t: { id: string }) => t.id === res.body.id)
    expect(row.createdAt).toBe(res.body.createdAt)
  })

  it('gives admins no task-creation route — they do not open tasks for people', async () => {
    const res = await request(app).post(`${api}/tasks`).set(auth(hrToken)).send({ title: 'Do this' })
    expect(res.status).toBe(403)
    expect(res.body.code).toBe('EMPLOYEE_ONLY')
  })

  it('rejects a due date before the start date', async () => {
    const res = await createTask(empToken, { startDate: '2026-09-10', dueDate: '2026-09-01' })
    expect(res.status).toBe(422)
  })
})

describe('Subtasks, status and hours (PRD §69–§72)', () => {
  it('accepts subtasks and status changes', async () => {
    const task = await createTask()
    const sub = await request(app).post(`${api}/tasks/${task.body.id}/subtasks`)
      .set(auth(empToken)).send({ title: 'First part' })
    expect(sub.status).toBe(201)

    const updated = await request(app).patch(`${api}/tasks/${task.body.id}`)
      .set(auth(empToken)).send({ status: 'IN_PROGRESS' })
    expect(updated.body.status).toBe('IN_PROGRESS')
    expect(updated.body.subtasks).toHaveLength(1)
  })

  it('updates a subtask through its task, and refuses one from another task', async () => {
    const task = await createTask()
    const other = await createTask(empToken, { title: 'Different task' })
    const sub = await request(app).post(`${api}/tasks/${task.body.id}/subtasks`)
      .set(auth(empToken)).send({ title: 'Part one' })

    const ok = await request(app).patch(`${api}/tasks/${task.body.id}/subtasks/${sub.body.id}`)
      .set(auth(empToken)).send({ status: 'COMPLETED' })
    expect(ok.status).toBe(200)
    expect(ok.body.status).toBe('COMPLETED')

    // Addressing it under the wrong task must not work — the nesting is the
    // ownership check, not decoration.
    const wrong = await request(app).patch(`${api}/tasks/${other.body.id}/subtasks/${sub.body.id}`)
      .set(auth(empToken)).send({ status: 'TODO' })
    expect(wrong.status).toBe(404)
  })

  it('stamps completedAt, and clears it if the task reopens', async () => {
    const task = await createTask()
    const done = await request(app).patch(`${api}/tasks/${task.body.id}`)
      .set(auth(empToken)).send({ status: 'COMPLETED' })
    expect(done.body.completedAt).not.toBeNull()

    const reopened = await request(app).patch(`${api}/tasks/${task.body.id}`)
      .set(auth(empToken)).send({ status: 'IN_PROGRESS' })
    expect(reopened.body.completedAt).toBeNull()
  })

  it('keeps a multi-day task as ONE task with per-day hours (PRD §72)', async () => {
    const task = await createTask()
    for (const [workDate, minutes] of [['2026-09-01', 120], ['2026-09-02', 240], ['2026-09-03', 90]] as const) {
      await request(app).post(`${api}/tasks/${task.body.id}/time-entries`)
        .set(auth(empToken)).send({ workDate, minutes }).expect(201)
    }
    const res = await request(app).get(`${api}/tasks/${task.body.id}`).set(auth(empToken))
    expect(res.body.timeEntries).toHaveLength(3)
    expect(res.body.totalMinutes).toBe(450)
    // Still one task — not three daily copies.
    expect(await prisma.task.count({ where: { employeeId: techEmployee } })).toBe(1)
  })

  it('rejects an impossible number of minutes', async () => {
    const task = await createTask()
    const res = await request(app).post(`${api}/tasks/${task.body.id}/time-entries`)
      .set(auth(empToken)).send({ workDate: '2026-09-01', minutes: 5000 })
    expect(res.status).toBe(422)
  })
})

describe('Review locks the task (PRD §73, §74)', () => {
  it('locks on the first review and records the feedback', async () => {
    const task = await createTask()
    const review = await request(app).post(`${api}/tasks/${task.body.id}/reviews`)
      .set(auth(deptToken)).send({ feedback: 'Good work, ship it.' })
    expect(review.status).toBe(201)
    expect(review.body.adminName).toBe('TechDA')

    const after = await request(app).get(`${api}/tasks/${task.body.id}`).set(auth(empToken))
    expect(after.body.isLocked).toBe(true)
    expect(after.body.lockedAt).not.toBeNull()
  })

  it('REFUSES every employee edit once locked', async () => {
    const task = await createTask()
    await request(app).post(`${api}/tasks/${task.body.id}/reviews`)
      .set(auth(hrToken)).send({ feedback: 'Reviewed' }).expect(201)

    const edit = await request(app).patch(`${api}/tasks/${task.body.id}`)
      .set(auth(empToken)).send({ status: 'COMPLETED' })
    expect(edit.status).toBe(409)
    expect(edit.body.code).toBe('TASK_LOCKED')

    // Locking cascades to subtasks and time entries — otherwise the feedback
    // would describe work that could still change underneath it.
    const sub = await request(app).post(`${api}/tasks/${task.body.id}/subtasks`)
      .set(auth(empToken)).send({ title: 'Sneaky addition' })
    expect(sub.status).toBe(409)

    const time = await request(app).post(`${api}/tasks/${task.body.id}/time-entries`)
      .set(auth(empToken)).send({ workDate: '2026-09-01', minutes: 60 })
    expect(time.status).toBe(409)
  })

  it('still lets the employee READ the task and its feedback (PRD §74)', async () => {
    const task = await createTask()
    await request(app).post(`${api}/tasks/${task.body.id}/reviews`)
      .set(auth(hrToken)).send({ feedback: 'Needs more detail' }).expect(201)

    const res = await request(app).get(`${api}/tasks/${task.body.id}`).set(auth(empToken))
    expect(res.status).toBe(200)
    expect(res.body.reviews[0].feedback).toBe('Needs more detail')
  })

  it('appends later reviews as history rather than replacing them', async () => {
    const task = await createTask()
    await request(app).post(`${api}/tasks/${task.body.id}/reviews`)
      .set(auth(deptToken)).send({ feedback: 'First pass' }).expect(201)
    await request(app).post(`${api}/tasks/${task.body.id}/reviews`)
      .set(auth(hrToken)).send({ feedback: 'Second opinion' }).expect(201)

    const res = await request(app).get(`${api}/tasks/${task.body.id}`).set(auth(hrToken))
    expect(res.body.reviews.map((r: { feedback: string }) => r.feedback))
      .toEqual(['First pass', 'Second opinion'])
    expect(res.body.isLocked).toBe(true)
  })

  it('locks in the same transaction as the review is written', async () => {
    const task = await createTask()
    await request(app).post(`${api}/tasks/${task.body.id}/reviews`)
      .set(auth(hrToken)).send({ feedback: 'x' }).expect(201)
    const stored = await prisma.task.findUniqueOrThrow({ where: { id: task.body.id } })
    // A review can never exist against an unlocked task, so there is no window
    // in which the employee could edit work the feedback describes.
    expect(stored.isLocked).toBe(true)
    expect(await prisma.taskReview.count({ where: { taskId: task.body.id } })).toBe(1)
  })

  it('audits the review (PRD §97)', async () => {
    const task = await createTask()
    await request(app).post(`${api}/tasks/${task.body.id}/reviews`)
      .set(auth(deptToken)).send({ feedback: 'x' }).expect(201)
    const audit = await prisma.auditLog.findFirst({
      where: { action: 'task.review', entityId: task.body.id },
    })
    expect(audit?.actorNameSnapshot).toBe('TechDA')
  })
})

describe('Visibility (PRD §75)', () => {
  it('shows an employee only their own tasks', async () => {
    await createTask()
    await createTask(otherToken)
    const res = await request(app).get(`${api}/tasks`).set(auth(empToken))
    expect(res.body.meta.total).toBe(1)
    expect(res.body.data[0].employeeId).toBe(techEmployee)
  })

  it('scopes a Department Admin to their department', async () => {
    await createTask()
    await createTask(otherToken)

    const tech = await request(app).get(`${api}/tasks`).set(auth(deptToken))
    expect(tech.body.meta.total).toBe(1)

    const sales = await request(app).get(`${api}/tasks`).set(auth(otherDeptToken))
    expect(sales.body.meta.total).toBe(1)
    expect(sales.body.data[0].employeeId).not.toBe(techEmployee)
  })

  it('gives HR organisation-wide visibility', async () => {
    await createTask()
    await createTask(otherToken)
    const res = await request(app).get(`${api}/tasks`).set(auth(hrToken))
    expect(res.body.meta.total).toBe(2)
  })

  it('REFUSES a Department Admin reviewing another department’s task', async () => {
    const task = await createTask()
    const res = await request(app).post(`${api}/tasks/${task.body.id}/reviews`)
      .set(auth(otherDeptToken)).send({ feedback: 'Not mine to review' })
    expect(res.status).toBe(404)
    // Nothing was written, and the task is still open to its owner.
    expect(await prisma.taskReview.count({ where: { taskId: task.body.id } })).toBe(0)
    const stored = await prisma.task.findUniqueOrThrow({ where: { id: task.body.id } })
    expect(stored.isLocked).toBe(false)
  })

  it('REFUSES an employee editing someone else’s task', async () => {
    const task = await createTask()
    const res = await request(app).patch(`${api}/tasks/${task.body.id}`)
      .set(auth(otherToken)).send({ status: 'COMPLETED' })
    expect(res.status).toBe(403)
  })
})

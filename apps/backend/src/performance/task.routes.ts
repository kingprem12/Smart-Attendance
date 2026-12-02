import { Router } from 'express'
import { authenticate } from '../middleware/authenticate.js'
import { requireAdmin, requireEmployee } from '../middleware/authorize.js'
import { validate } from '../middleware/validate.js'
import { uuidParam } from '../common/params.js'
import * as schemas from './task.schemas.js'
import * as service from './task.service.js'

export const taskRouter = Router()
taskRouter.use(authenticate)

taskRouter.get('/', validate(schemas.listTasksSchema, 'query'), async (req, res) => {
  res.json(await service.listTasks(req.subject!, req.query as never))
})

taskRouter.get('/:taskId', async (req, res) => {
  res.json(await service.getTask(req.subject!, uuidParam(req, 'taskId')))
})

// Employees create and maintain their own tasks (PRD §68). There is no
// admin-side create: administrators do not open tasks on someone's behalf.
taskRouter.post('/', requireEmployee, validate(schemas.createTaskSchema), async (req, res) => {
  res.status(201).json(await service.createTask(req.subject!.id, req.body))
})

taskRouter.patch(
  '/:taskId',
  requireEmployee,
  validate(schemas.updateTaskSchema),
  async (req, res) => {
    res.json(await service.updateTask(req.subject!.id, uuidParam(req, 'taskId'), req.body))
  },
)

taskRouter.post(
  '/:taskId/subtasks',
  requireEmployee,
  validate(schemas.subtaskSchema),
  async (req, res) => {
    res.status(201).json(await service.addSubtask(req.subject!.id, uuidParam(req, 'taskId'), req.body.title))
  },
)

taskRouter.patch(
  '/:taskId/subtasks/:subtaskId',
  requireEmployee,
  validate(schemas.updateSubtaskSchema),
  async (req, res) => {
    res.json(
      await service.updateSubtask(
        req.subject!.id,
        uuidParam(req, 'taskId'),
        uuidParam(req, 'subtaskId'),
        req.body.status,
      ),
    )
  },
)

taskRouter.post(
  '/:taskId/time-entries',
  requireEmployee,
  validate(schemas.timeEntrySchema),
  async (req, res) => {
    res.status(201).json(await service.addTimeEntry(req.subject!.id, uuidParam(req, 'taskId'), req.body))
  },
)

// Review is the one write a Department Admin has (PRD §24, §75), scoped to
// their own department by the service.
taskRouter.post(
  '/:taskId/reviews',
  requireAdmin(),
  validate(schemas.reviewSchema),
  async (req, res) => {
    res.status(201).json(await service.reviewTask(req.subject!, uuidParam(req, 'taskId'), req.body.feedback))
  },
)

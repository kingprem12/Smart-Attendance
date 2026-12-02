import { Router } from 'express'
import { validate } from '../middleware/validate.js'
import { authenticate } from '../middleware/authenticate.js'
import { loginSchema, refreshSchema, unifiedLoginSchema } from './auth.schemas.js'
import * as controller from './auth.controller.js'

export const authRouter = Router()

// The website's one login page. The two below stay for the mobile app and for
// anything still calling them; all three share the same attempt limits.
authRouter.post('/login', validate(unifiedLoginSchema), controller.login)
authRouter.post('/employee/login', validate(loginSchema), controller.employeeLogin)
authRouter.post('/admin/login', validate(loginSchema), controller.adminLogin)
authRouter.post('/refresh', validate(refreshSchema), controller.refresh)
authRouter.post('/logout', controller.logout)
authRouter.get('/me', authenticate, controller.me)

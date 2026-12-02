import { Router } from 'express'
import { authenticate } from '../middleware/authenticate.js'
import { requireAdmin, ORG_WIDE_ROLES } from '../middleware/authorize.js'
import { validate } from '../middleware/validate.js'
import { uuidParam } from '../common/params.js'
import * as schemas from './payroll.schemas.js'
import * as service from './payroll.service.js'
import * as structures from './structures.service.js'
import * as accounts from './accounts.service.js'
import * as runs from './run.service.js'
import * as journal from './journal.service.js'
import {
  generatePayslipsForRun, payslipForRunLine, publishPayslipsForRun,
} from './run-payslips.service.js'
import * as epf from './epf.service.js'
import { suggestForPayslip } from './suggest.js'
import { unprocessable } from '../common/errors.js'

export const payrollRouter = Router()

payrollRouter.use(authenticate)

/**
 * Pay is organisation-wide sensitive (DENDO, 2026-10-15): a Department Admin
 * sees none of it, not even their own team's. That is stricter than the rest
 * of the panel, where they can read their department — salaries are the one
 * thing being in charge of people does not entitle you to.
 *
 * The employee routes below are the exception, and they serve only the
 * person's own ISSUED payslips.
 */
const canManagePay = requireAdmin(...ORG_WIDE_ROLES)

// --- what an employee may reach: their own issued payslips, and nothing else.

payrollRouter.get(
  '/payslips',
  validate(schemas.listPayslipsSchema, 'query'),
  async (req, res) => {
    res.json(await service.listPayslips(req.subject!, req.query as never))
  },
)

/**
 * What the HRMS already knows about the month — attendance, leave and what has
 * been issued this year (DENDO, 2026-10-20).
 *
 * Before `/payslips/:payslipId`, or "suggest" would be read as an id. It only
 * ever suggests: nothing here is written to a payslip without HR accepting it.
 */
payrollRouter.get('/payslips/suggest', canManagePay, async (req, res) => {
  const employeeId = String(req.query.employeeId ?? '')
  const month = String(req.query.month ?? '')
  if (!/^[0-9a-f-]{36}$/i.test(employeeId)) {
    throw unprocessable('EMPLOYEE_ID_REQUIRED', 'Name the employee, as a UUID.')
  }
  if (!/^\d{4}-\d{2}$/.test(month)) {
    throw unprocessable('MONTH_REQUIRED', 'Give the month as YYYY-MM.')
  }
  res.json(await suggestForPayslip(employeeId, month))
})

payrollRouter.get('/payslips/:payslipId', async (req, res) => {
  res.json(await service.getPayslip(req.subject!, uuidParam(req, 'payslipId')))
})

// --- the rest is HR and Super Admin only.

payrollRouter.get('/components', canManagePay, async (req, res) => {
  // `forEmployeeType` narrows the library to what suits that kind of person.
  const forType = req.query.forEmployeeType
  const narrowed = forType === 'EMPLOYEE' || forType === 'INTERN' ? forType : undefined
  res.json(await service.listPayComponents(narrowed))
})

payrollRouter.post(
  '/components',
  canManagePay,
  validate(schemas.payComponentSchema),
  async (req, res) => {
    res.status(201).json(await service.createPayComponent(req.subject!, req.body))
  },
)

payrollRouter.patch(
  '/components/:componentId',
  canManagePay,
  validate(schemas.updatePayComponentSchema),
  async (req, res) => {
    res.json(
      await service.updatePayComponent(req.subject!, uuidParam(req, 'componentId'), req.body),
    )
  },
)

payrollRouter.delete('/components/:componentId', canManagePay, async (req, res) => {
  res.json(await service.deletePayComponent(req.subject!, uuidParam(req, 'componentId')))
})

// --- salary structures: the reusable breakdowns (DENDO, 2026-10-22).

payrollRouter.get('/structures', canManagePay, async (_req, res) => {
  res.json(await structures.listSalaryStructures())
})

payrollRouter.post(
  '/structures',
  canManagePay,
  validate(schemas.salaryStructureSchema),
  async (req, res) => {
    res.status(201).json(await structures.createSalaryStructure(req.subject!, req.body))
  },
)

payrollRouter.get('/structures/:structureId', canManagePay, async (req, res) => {
  res.json(await structures.getSalaryStructure(uuidParam(req, 'structureId')))
})

payrollRouter.patch(
  '/structures/:structureId',
  canManagePay,
  validate(schemas.updateSalaryStructureSchema),
  async (req, res) => {
    res.json(
      await structures.updateSalaryStructure(
        req.subject!,
        uuidParam(req, 'structureId'),
        req.body,
      ),
    )
  },
)

payrollRouter.delete('/structures/:structureId', canManagePay, async (req, res) => {
  res.json(await structures.deleteSalaryStructure(req.subject!, uuidParam(req, 'structureId')))
})

// --- the payroll run: DENDO's payroll entry (DENDO, 2026-10-22).
//
// Preparing, correcting and reviewing is HR's. Approving, marking paid and
// cancelling an approved run is a Super Admin's — the service enforces that,
// not the router, because the rule belongs with the act.

payrollRouter.get(
  '/runs',
  canManagePay,
  validate(schemas.listRunsSchema, 'query'),
  async (req, res) => {
    res.json(await runs.listRuns(req.query as never))
  },
)

payrollRouter.post(
  '/runs',
  canManagePay,
  validate(schemas.createRunSchema),
  async (req, res) => {
    res.status(201).json(await runs.createRun(req.subject!, req.body))
  },
)

payrollRouter.get('/runs/:runId', canManagePay, async (req, res) => {
  res.json(await runs.getRun(uuidParam(req, 'runId')))
})

payrollRouter.patch(
  '/runs/:runId',
  canManagePay,
  validate(schemas.setRunWorkingDaysSchema),
  async (req, res) => {
    res.json(await runs.setRunWorkingDays(req.subject!, uuidParam(req, 'runId'), req.body))
  },
)

payrollRouter.post('/runs/:runId/recalculate', canManagePay, async (req, res) => {
  res.json(await runs.recalculateRun(req.subject!, uuidParam(req, 'runId')))
})

/**
 * A line is addressed on its own path rather than under `/runs/:runId/lines`,
 * so no request can be read as a run whose id happens to be "lines" — the
 * ambiguity is harmless today and the sort that bites later (2026-10-22).
 */
/**
 * The payslip for one person in a run — the real one once it exists, and
 * before that a preview of the one that will be generated, so a month can be
 * checked before anything is issued (Raj, 2026-10-22).
 */
payrollRouter.get('/run-lines/:lineId/payslip', canManagePay, async (req, res) => {
  res.json(await payslipForRunLine(req.subject!, uuidParam(req, 'lineId')))
})

payrollRouter.patch(
  '/run-lines/:lineId',
  canManagePay,
  validate(schemas.updateRunLineSchema),
  async (req, res) => {
    res.json(await runs.updateRunLine(req.subject!, uuidParam(req, 'lineId'), req.body))
  },
)

payrollRouter.post('/runs/:runId/review', canManagePay, async (req, res) => {
  res.json(await runs.reviewRun(req.subject!, uuidParam(req, 'runId')))
})

payrollRouter.post('/runs/:runId/approve', canManagePay, async (req, res) => {
  res.json(await runs.approveRun(req.subject!, uuidParam(req, 'runId')))
})

payrollRouter.post('/runs/:runId/mark-paid', canManagePay, async (req, res) => {
  res.json(await runs.markRunPaid(req.subject!, uuidParam(req, 'runId')))
})

payrollRouter.post(
  '/runs/:runId/cancel',
  canManagePay,
  validate(schemas.cancelRunSchema),
  async (req, res) => {
    res.json(await runs.cancelRun(req.subject!, uuidParam(req, 'runId'), req.body))
  },
)

// --- the accounting entry, and the payslips, both made from an approved run.

// There is no POST for a run's journal entry any more: it is made with the
// run and rebuilt as the run changes (DENDO, 2026-10-26), so there is nothing
// left to press.

payrollRouter.get('/runs/:runId/journal-entry', canManagePay, async (req, res) => {
  res.json(await journal.getJournalEntry(uuidParam(req, 'runId')))
})

/** The entry as a CSV for the accountant to open. */
payrollRouter.get('/runs/:runId/journal-entry.csv', canManagePay, async (req, res) => {
  const { filename, csv } = await journal.journalEntryCsv(uuidParam(req, 'runId'))
  res.setHeader('Content-Type', 'text/csv; charset=utf-8')
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`)
  res.send(csv)
})

/**
 * Issues every draft payslip the run produced, in one act (Raj, 2026-10-23).
 *
 * Still deliberate, and still separate from generating — but one act rather
 * than one per person.
 */
payrollRouter.post('/runs/:runId/payslips/issue', canManagePay, async (req, res) => {
  res.json(await publishPayslipsForRun(req.subject!, uuidParam(req, 'runId')))
})

payrollRouter.post('/runs/:runId/payslips', canManagePay, async (req, res) => {
  res.status(201).json(await generatePayslipsForRun(req.subject!, uuidParam(req, 'runId')))
})

// --- EPF Form 11: a joining declaration, kept apart from pay (D111).

payrollRouter.get('/epf-form-11/:employeeId', canManagePay, async (req, res) => {
  res.json(await epf.getEpfForm11(uuidParam(req, 'employeeId')))
})

payrollRouter.put(
  '/epf-form-11/:employeeId',
  canManagePay,
  validate(schemas.epfForm11Schema),
  async (req, res) => {
    res.json(await epf.saveEpfForm11(req.subject!, uuidParam(req, 'employeeId'), req.body))
  },
)

// --- the ledger accounts the journal entry posts to.

payrollRouter.get('/accounts', canManagePay, async (_req, res) => {
  res.json(await accounts.listPayrollAccounts())
})

payrollRouter.post(
  '/accounts',
  canManagePay,
  validate(schemas.payrollAccountSchema),
  async (req, res) => {
    res.status(201).json(await accounts.createPayrollAccount(req.subject!, req.body))
  },
)

payrollRouter.patch(
  '/accounts/:accountId',
  canManagePay,
  validate(schemas.updatePayrollAccountSchema),
  async (req, res) => {
    res.json(
      await accounts.updatePayrollAccount(req.subject!, uuidParam(req, 'accountId'), req.body),
    )
  },
)

payrollRouter.delete('/accounts/:accountId', canManagePay, async (req, res) => {
  res.json(await accounts.deletePayrollAccount(req.subject!, uuidParam(req, 'accountId')))
})

payrollRouter.get('/salaries/:employeeId', canManagePay, async (req, res) => {
  res.json(await service.salaryHistory(uuidParam(req, 'employeeId')))
})

payrollRouter.put(
  '/salaries/:employeeId',
  canManagePay,
  validate(schemas.setSalarySchema),
  async (req, res) => {
    res.json(await service.setSalary(req.subject!, uuidParam(req, 'employeeId'), req.body))
  },
)

payrollRouter.post(
  '/payslips',
  canManagePay,
  validate(schemas.generatePayslipSchema),
  async (req, res) => {
    res.status(201).json(await service.generatePayslip(req.subject!, req.body))
  },
)

payrollRouter.patch(
  '/payslips/:payslipId',
  canManagePay,
  validate(schemas.updatePayslipSchema),
  async (req, res) => {
    res.json(await service.updatePayslip(req.subject!, uuidParam(req, 'payslipId'), req.body))
  },
)

payrollRouter.post('/payslips/:payslipId/publish', canManagePay, async (req, res) => {
  res.json(await service.publishPayslip(req.subject!, uuidParam(req, 'payslipId')))
})

payrollRouter.delete('/payslips/:payslipId', canManagePay, async (req, res) => {
  res.json(await service.deletePayslip(req.subject!, uuidParam(req, 'payslipId')))
})

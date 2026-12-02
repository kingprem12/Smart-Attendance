import { prisma } from '../database/prisma.js'
import { recordAudit } from '../audit/audit.service.js'
import { isOrgWide } from '../middleware/authorize.js'
import { forbidden, notFound } from '../common/errors.js'
import type { AuthSubject } from '../middleware/authenticate.js'

interface ReportAccess {
  reportType: 'INDIVIDUAL' | 'MONTHLY'
  action: 'GENERATE' | 'DOWNLOAD'
  employeeId?: string
  departmentId?: string
  from: string
  to: string
}

/**
 * Records that an admin generated or downloaded a report (PRD §117).
 *
 * The subject is verified against the caller's scope before anything is
 * written. The report data itself is already scoped by the endpoints the panel
 * reads, so this check is not what protects the data — it protects the audit
 * log, which would otherwise accept a claim about any employee from any admin
 * and become evidence of something that never happened.
 */
export const recordReportAccess = async (
  subject: AuthSubject,
  input: ReportAccess,
  context: { ipAddress?: string | null; userAgent?: string | null },
) => {
  if (subject.type !== 'ADMIN') throw forbidden()

  let employeeSnapshot: string | null = null

  if (input.employeeId) {
    const employee = await prisma.employee.findFirst({
      where: {
        id: input.employeeId,
        ...(isOrgWide(subject)
          ? {}
          : {
              departmentHistory: {
                some: { departmentId: subject.departmentId ?? '', effectiveTo: null },
              },
            }),
      },
      select: { employeeCode: true, firstName: true, lastName: true },
    })
    // Indistinguishable from "does not exist" on purpose: a Department Admin
    // must not learn that an employee exists in another department.
    if (!employee) throw notFound('EMPLOYEE_NOT_FOUND', 'Employee not found.')
    employeeSnapshot = `${employee.employeeCode} · ${employee.firstName} ${employee.lastName}`
  }

  if (input.departmentId && !isOrgWide(subject) && input.departmentId !== subject.departmentId) {
    throw forbidden('DEPARTMENT_OUT_OF_SCOPE', 'That department is outside your scope.')
  }

  await recordAudit(subject, {
    // `domain.verb`, matching every other action in the log.
    action: input.action === 'DOWNLOAD' ? 'report.download' : 'report.generate',
    entityType: 'Report',
    entityId: input.employeeId ?? input.departmentId ?? null,
    // The filters are the point of the record: "who saw whose data, for when".
    afterData: {
      reportType: input.reportType,
      from: input.from,
      to: input.to,
      ...(employeeSnapshot ? { employee: employeeSnapshot } : {}),
      ...(input.departmentId ? { departmentId: input.departmentId } : {}),
    },
    ipAddress: context.ipAddress ?? null,
    userAgent: context.userAgent ?? null,
  })
}

/** Shapes mirroring docs/openapi.yaml. CI keeps that spec in step with the API. */

export type AdminRole = 'SUPER_ADMIN' | 'HR_ADMIN' | 'DEPARTMENT_ADMIN'
export type EmployeeStatus = 'ACTIVE' | 'INACTIVE' | 'TERMINATED'
export type EmployeeType = 'EMPLOYEE' | 'INTERN'
export type RequestStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED'

export interface Admin {
  id: string
  name: string
  email: string
  role: AdminRole
  departmentId: string | null
  department: { id: string; name: string } | null
  isActive: boolean
  lastLoginAt: string | null
}

export interface Department {
  id: string
  name: string
  status: 'ACTIVE' | 'INACTIVE'
  activeEmployeeCount: number
}

export interface Employee {
  id: string
  employeeCode: string
  firstName: string
  lastName: string
  email: string
  type: EmployeeType
  status: EmployeeStatus
  designation: string | null
  joiningDate: string
  mobileNumber: string | null
  profileImageId: string | null
  profileImageUrl?: string | null
  bloodGroup: string | null
  emergencyName: string | null
  emergencyRelation: string | null
  emergencyMobile: string | null
  terminatedAt: string | null
  /** Set while status is INACTIVE — a hold, not a departure. */
  heldAt: string | null
  holdReason: string | null
  /** Informational: nothing restores the account automatically. */
  expectedReturnOn: string | null
  currentDepartment: Department | null
}

export interface Paginated<T> {
  data: T[]
  meta: { page: number; pageSize: number; total: number; totalPages: number }
}

export interface AdminDashboard {
  date: string
  scope: 'ORGANISATION' | 'DEPARTMENT'
  headcount: { active: number; interns: number }
  attendanceToday: { present: number; absent: number; onLeaveOrWfh: number }
  pendingApprovals: {
    leave: number
    permission: number
    wfh: number
    attendanceCorrections: number
    actionableByYou: boolean
  }
  unresolvedAttendanceFlags: number
  openQueries: number
  warnings: { code: string; message: string; month: string }[]
  leaveSummary: {
    month: string
    approvedRequests: number
    daysThisMonth: { casual: number; sick: number; lossOfPay: number }
    pendingRequests: number
    onLeaveToday: number
    upcomingApprovedLeaves: number
    /** Ledger-derived (D11). May legitimately be negative (D22). */
    totalCasualBalance: number
  }
  performanceSummary: {
    month: string
    totalTasks: number
    todo: number
    inProgress: number
    blocked: number
    completed: number
    completionRate: number
    completedThisMonth: number
    awaitingReview: number
    hoursLoggedThisMonth: number
  }
  alerts: {
    code: string
    severity: 'INFO' | 'WARNING' | 'CRITICAL'
    title: string
    message: string
    count: number
    href: string
    /** False for a Department Admin on items only HR can act on (D30, D50). */
    actionable: boolean
  }[]
  upcomingEvents: {
    id: string
    date: string
    endDate: string
    type: string
    title: string
    description: string | null
    isWorkingDay: boolean | null
  }[]
  recentActivity: {
    id: string
    at: string
    kind: 'LEAVE' | 'PERMISSION' | 'WFH' | 'ATTENDANCE' | 'QUERY' | 'PERFORMANCE'
    title: string
    detail: string
    href: string
  }[]
}

export interface AttendanceTrend {
  month: string
  scope: 'ORGANISATION' | 'DEPARTMENT'
  activeEmployees: number
  workingDays: number
  totals: {
    present: number
    wfh: number
    leave: number
    absent: number
    halfDay: number
    incomplete: number
    late: number
  }
  /** Against working days × current headcount, so approximate across joiners/leavers. */
  attendanceRate: number
  days: {
    date: string
    isWorkingDay: boolean
    exceptionType: string | null
    present: number
    wfh: number
    leave: number
    absent: number
    halfDay: number
    incomplete: number
    late: number
  }[]
}

export interface AuthResponse {
  accessToken: string
  refreshToken: string
  expiresIn: number
  subjectType: 'ADMIN' | 'EMPLOYEE'
}

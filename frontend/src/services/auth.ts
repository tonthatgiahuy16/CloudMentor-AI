import { API_BASE_URL } from './apiConfig'
import { setDraftCacheOwner } from './onboardingStore'

export type UserRole = 'admin' | 'employee'

export interface AuthIdentity {
  employee_id: string
  role: UserRole
}

interface LoginResponsePayload {
  employee_id: string
  role: UserRole
}

const LEGACY_TOKEN_STORAGE_KEY = 'cloudmentor.access_token'

function removeLegacyToken(): void {
  try {
    localStorage.removeItem(LEGACY_TOKEN_STORAGE_KEY)
  } catch {
    // Browsers can deny storage access even when session cookies work.
  }
}

let currentIdentity: AuthIdentity | null = null
let sessionRevision = 0

function isUserRole(value: unknown): value is UserRole {
  return value === 'admin' || value === 'employee'
}

export function getIdentity(): AuthIdentity | null {
  return currentIdentity
}

export const SESSION_EXPIRED = 'cloudmentor:session-expired'

export function expireSession(identity: AuthIdentity | null): void {
  if (!identity || identity !== currentIdentity) return
  clearSession()
  window.dispatchEvent(new Event(SESSION_EXPIRED))
}

export async function restoreSession(): Promise<AuthIdentity | null> {
  const revision = ++sessionRevision
  removeLegacyToken()

  try {
    const response = await fetch(`${API_BASE_URL}/auth/me`, {
      credentials: 'include',
    })

    if (revision !== sessionRevision) return null
    if (!response.ok) {
      currentIdentity = null
      setDraftCacheOwner(null)
      return null
    }

    const payload: unknown = await response.json()
    if (revision !== sessionRevision) return null
    if (
      typeof payload !== 'object'
      || payload === null
      || !('employee_id' in payload)
      || !('role' in payload)
      || typeof payload.employee_id !== 'string'
      || !payload.employee_id
      || !isUserRole(payload.role)
    ) {
      currentIdentity = null
      setDraftCacheOwner(null)
      return null
    }

    currentIdentity = {
      employee_id: payload.employee_id,
      role: payload.role,
    }
    setDraftCacheOwner(currentIdentity.role === 'admin' ? currentIdentity.employee_id : null)
    return currentIdentity
  } catch {
    if (revision !== sessionRevision) return null
    currentIdentity = null
    setDraftCacheOwner(null)
    return null
  }
}

export async function login(
  employeeId: string,
  password: string,
): Promise<AuthIdentity> {
  const body = new URLSearchParams()
  body.set('username', employeeId)
  body.set('password', password)

  let response: Response
  try {
    response = await fetch(`${API_BASE_URL}/auth/login`, {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'X-Requested-With': 'XMLHttpRequest',
      },
      body,
    })
  } catch {
    throw new Error(
      'Không thể kết nối đến máy chủ. Vui lòng kiểm tra backend và thử lại.',
    )
  }

  if (!response.ok) {
    if (response.status === 401) {
      throw new Error('Mã nhân viên hoặc mật khẩu không đúng')
    }
    if (response.status === 429) {
      throw new Error('Thử đăng nhập quá nhiều lần. Vui lòng thử lại sau 1 phút.')
    }
    throw new Error('Không thể đăng nhập. Vui lòng thử lại.')
  }

  const payload: LoginResponsePayload = await response.json()

  if (
    typeof payload.employee_id !== 'string'
    || !payload.employee_id
    || !isUserRole(payload.role)
  ) {
    throw new Error('Phản hồi đăng nhập không hợp lệ')
  }

  removeLegacyToken()
  sessionRevision++
  currentIdentity = {
    employee_id: payload.employee_id,
    role: payload.role,
  }
  setDraftCacheOwner(currentIdentity.role === 'admin' ? currentIdentity.employee_id : null)

  return currentIdentity
}

export async function logout(): Promise<void> {
  let response: Response
  try {
    response = await fetch(`${API_BASE_URL}/auth/logout`, {
      method: 'POST',
      credentials: 'include',
      headers: {
        'X-Requested-With': 'XMLHttpRequest',
      },
    })
  } catch {
    throw new Error('Không thể kết nối máy chủ để đăng xuất. Vui lòng thử lại.')
  }

  if (!response.ok) {
    throw new Error('Không thể đăng xuất khỏi máy chủ. Vui lòng thử lại.')
  }

  clearSession()
}

export function clearSession(): void {
  sessionRevision++
  currentIdentity = null
  setDraftCacheOwner(null)
  removeLegacyToken()
}

import { type FormEvent, useEffect, useMemo, useRef, useState } from 'react'

import ChatPanel from './components/ChatPanel'
import MyResultsPanel from './components/MyResultsPanel'
import OnboardingQuizPanel from './components/OnboardingQuizPanel'
import SubjectLifecyclePanel from './components/SubjectLifecyclePanel'
import { Drawer, ModalDialog } from './components/Overlay'
import TrainingOverviewPanel from './components/TrainingOverviewPanel'
import UploadPanel from './components/UploadPanel'
import {
  activatePolicyVersion,
  deleteDocument,
  getDocuments,
  getSubjects,
} from './services/api'
import {
  getIdentity,
  login,
  logout,
  restoreSession,
  SESSION_EXPIRED,
  type AuthIdentity,
  type UserRole,
} from './services/auth'
import { isDocumentApplicableNow } from './services/onboardingStore'
import type {
  DocumentRecord,
  DocumentStatus,
} from './types/document'
import type { SubjectRecord } from './types/subject'
import './WorkspaceApp.css'

const IS_DEMO_MODE = import.meta.env.VITE_DEMO_MODE === 'true'

const STATUS_LABELS: Record<DocumentStatus, string> = {
  UPLOADED: 'Đã tiếp nhận',
  PROCESSING: 'Đang lập chỉ mục',
  INDEXED: 'Đã lập chỉ mục',
  FAILED: 'Lỗi chỉ mục',
  DELETED: 'Đã gỡ',
}

function formatDate(value: string): string {
  return new Intl.DateTimeFormat('vi-VN', {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(value))
}

type ActivePage =
  | 'library'
  | 'authoring'
  | 'overview'
  | 'chat'
  | 'quiz'
  | 'my-results'
type LibraryView = 'sources' | 'lifecycle'

const PAGE_LABELS: Record<ActivePage, string> = {
  library: 'Kho chính sách',
  authoring: 'Biên soạn đề',
  overview: 'Tổng quan đào tạo',
  chat: 'Tra cứu nội quy',
  quiz: 'Làm bài kiểm tra',
  'my-results': 'Kết quả của tôi',
}

const ROLE_PAGES: Record<UserRole, ActivePage[]> = {
  admin: ['library', 'authoring', 'overview'],
  employee: ['chat', 'quiz', 'my-results'],
}

function NavigationIcon({ type }: { type: ActivePage }) {
  if (type === 'library') {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v16H6.5A2.5 2.5 0 0 0 4 21.5v-16Z" />
        <path d="M4 18.5A2.5 2.5 0 0 1 6.5 16H20" />
      </svg>
    )
  }

  if (type === 'authoring') {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
        <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
      </svg>
    )
  }

  if (type === 'chat') {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M20 15a3 3 0 0 1-3 3H9l-5 3V7a3 3 0 0 1 3-3h10a3 3 0 0 1 3 3v8Z" />
        <path d="M8 9h8M8 13h5" />
      </svg>
    )
  }

  if (type === 'quiz') {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M9 11l3 3L22 4" />
        <path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" />
      </svg>
    )
  }

  if (type === 'my-results') {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z" />
      </svg>
    )
  }

  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M18 20V10M12 20V4M6 20v-6" />
    </svg>
  )
}

function WorkspaceApp() {
  const [identity, setIdentity] = useState<AuthIdentity | null>(
    () => getIdentity(),
  )
  const [isRestoringSession, setIsRestoringSession] = useState(true)
  const userRole: UserRole = identity?.role ?? 'employee'
  const [activePage, setActivePage] = useState<ActivePage>(
    () => (getIdentity()?.role === 'admin' ? 'library' : 'chat'),
  )
  const [libraryView, setLibraryView] = useState<LibraryView>('sources')
  const [documents, setDocuments] = useState<DocumentRecord[]>([])
  const [subjects, setSubjects] = useState<SubjectRecord[]>([])
  const [selectedSubjectId, setSelectedSubjectId] = useState('')
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<DocumentRecord | null>(null)
  const [isUploadDrawerOpen, setIsUploadDrawerOpen] = useState(false)
  const [libraryNotice, setLibraryNotice] = useState<string | null>(null)
  const [highlightedDocumentId, setHighlightedDocumentId] = useState<string | null>(null)
  const highlightTimerRef = useRef<number | null>(null)
  const [activatingId, setActivatingId] = useState<string | null>(null)
  const [activationTarget, setActivationTarget] = useState<DocumentRecord | null>(null)
  const [activationDate, setActivationDate] = useState(
    () => new Intl.DateTimeFormat('en-CA').format(new Date()),
  )
  const [activationSupersedesId, setActivationSupersedesId] = useState('')
  const [overviewRefreshKey, setOverviewRefreshKey] = useState(0)
  const [loginEmployeeId, setLoginEmployeeId] = useState('')
  const [loginPassword, setLoginPassword] = useState('')
  const [loginError, setLoginError] = useState<string | null>(null)
  const [logoutError, setLogoutError] = useState<string | null>(null)
  const [isLoggingIn, setIsLoggingIn] = useState(false)
  const [docSearch, setDocSearch] = useState('')
  const [docStatusFilter, setDocStatusFilter] = useState<
    'all' | 'applicable' | 'awaiting_activation' | 'pending' | 'failed' | 'inactive'
  >('all')

  async function handleLogin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setLoginError(null)
    setIsLoggingIn(true)

    try {
      const nextIdentity = await login(
        loginEmployeeId.trim(),
        loginPassword,
      )

      setIdentity(nextIdentity)
      setActivePage(
        nextIdentity.role === 'admin' ? 'library' : 'chat',
      )
      setLoginPassword('')
    } catch (requestError) {
      setLoginError(
        requestError instanceof Error
          ? requestError.message
          : 'Không thể đăng nhập',
      )
    } finally {
      setIsLoggingIn(false)
    }
  }

  function resetWorkspace() {
    setIdentity(null)
    setLibraryView('sources')
    setIsLoading(true)
    setDocuments([])
    setSubjects([])
    setSelectedSubjectId('')
    setActivePage('chat')
    setError(null)
    setLogoutError(null)
  }

  useEffect(() => {
    function onExpired() {
      resetWorkspace()
      setLoginError('Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.')
    }
    window.addEventListener(SESSION_EXPIRED, onExpired)
    return () => window.removeEventListener(SESSION_EXPIRED, onExpired)
  }, [])

  async function handleLogout() {
    setLogoutError(null)
    try {
      await logout()
      resetWorkspace()
    } catch (requestError) {
      setLogoutError(
        requestError instanceof Error
          ? requestError.message
          : 'Không thể đăng xuất. Vui lòng thử lại.',
      )
    }
  }

  async function refreshDocuments() {
    setError(null)

    try {
      setDocuments(await getDocuments())
      return true
    } catch (requestError) {
      setError(
        requestError instanceof Error
          ? requestError.message
          : 'Đã xảy ra lỗi không xác định khi tải danh sách văn bản',
      )
      return false
    }
  }

  useEffect(() => () => {
    if (highlightTimerRef.current !== null) window.clearTimeout(highlightTimerRef.current)
  }, [])

  async function handleDocumentUploaded(documentId?: string) {
    const refreshed = await refreshDocuments()
    if (!documentId || !refreshed) return

    setLibraryNotice('Đã nạp tài liệu. Danh sách văn bản đã được cập nhật.')
    setHighlightedDocumentId(documentId)
    setIsUploadDrawerOpen(false)
    if (highlightTimerRef.current !== null) window.clearTimeout(highlightTimerRef.current)
    highlightTimerRef.current = window.setTimeout(() => {
      setHighlightedDocumentId(null)
      highlightTimerRef.current = null
    }, 1600)
  }

  async function refreshSubjects() {
    const result = await getSubjects()

    setSubjects(result)
    setSelectedSubjectId((currentId) => (
      result.some((subject) => subject.subject_id === currentId)
        ? currentId
        : result[0]?.subject_id ?? ''
    ))
  }

  async function refreshWorkspace() {
    if (!identity) return

    setIsLoading(true)
    setError(null)

    try {
      const [documentResult, subjectResult] = await Promise.all([
        identity.role === 'admin'
          ? getDocuments()
          : Promise.resolve<DocumentRecord[]>([]),
        getSubjects(),
      ])

      setDocuments(documentResult)
      setSubjects(subjectResult)
      setSelectedSubjectId((currentId) => (
        subjectResult.some((subject) => subject.subject_id === currentId)
          ? currentId
          : subjectResult[0]?.subject_id ?? ''
      ))
    } catch (requestError) {
      setError(
        requestError instanceof Error
          ? requestError.message
          : 'Đã xảy ra lỗi không xác định',
      )
    } finally {
      setIsLoading(false)
    }
  }

  useEffect(() => {
    let isMounted = true

    async function hydrateSession() {
      try {
        const restored = await restoreSession()
        if (!isMounted || !restored) return

        setIdentity(restored)
        setActivePage(restored.role === 'admin' ? 'library' : 'chat')
      } finally {
        if (isMounted) {
          setIsRestoringSession(false)
        }
      }
    }

    void hydrateSession()

    return () => {
      isMounted = false
    }
  }, [])

  useEffect(() => {
    if (!identity) {
      return
    }

    let isActive = true

    async function loadWorkspace() {
      try {
        const [documentResult, subjectResult] = await Promise.all([
          identity?.role === 'admin'
            ? getDocuments()
            : Promise.resolve<DocumentRecord[]>([]),
          getSubjects(),
        ])

        if (isActive) {
          setDocuments(documentResult)
          setSubjects(subjectResult)
          setSelectedSubjectId((currentId) => (
            subjectResult.some((subject) => subject.subject_id === currentId)
              ? currentId
              : subjectResult[0]?.subject_id ?? ''
          ))
        }
      } catch (requestError) {
        if (isActive) {
          setError(
            requestError instanceof Error
              ? requestError.message
              : 'Đã xảy ra lỗi không xác định',
          )
        }
      } finally {
        if (isActive) {
          setIsLoading(false)
        }
      }
    }

    void loadWorkspace()

    return () => {
      isActive = false
    }
  }, [identity])

  function handleSubjectCreated(subject: SubjectRecord) {
    setSubjects((current) => [...current, subject])
    setSelectedSubjectId(subject.subject_id)
  }

  async function handleLifecycleChanged() {
    await Promise.all([
      refreshDocuments(),
      refreshSubjects(),
    ])
  }

  function openActivationForm(document: DocumentRecord) {
    const today = new Intl.DateTimeFormat('en-CA').format(new Date())
    setActivationTarget(document)
    setActivationDate(today)
    setActivationSupersedesId('')
    setError(null)
  }

  async function handleConfirmActivateDocument(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!activationTarget) return

    setActivatingId(activationTarget.document_id)
    setError(null)
    setLibraryNotice(null)

    try {
      const targetName = activationTarget.filename
      await activatePolicyVersion({
        documentId: activationTarget.document_id,
        effectiveFrom: activationDate,
        supersedesDocumentId: activationSupersedesId || null,
      })
      setActivationTarget(null)
      setActivationSupersedesId('')
      await refreshDocuments()
      setLibraryNotice(`Đã kích hoạt áp dụng "${targetName}" từ ngày ${activationDate}.`)
    } catch (requestError) {
      setError(
        requestError instanceof Error
          ? requestError.message
          : 'Không thể kích hoạt phiên bản chính sách',
      )
    } finally {
      setActivatingId(null)
    }
  }

  async function handleConfirmDelete() {
    if (!deleteTarget) return
    const target = deleteTarget

    setDeletingId(target.document_id)
    setError(null)
    setLibraryNotice(null)

    try {
      await deleteDocument(target.document_id)
      setDeleteTarget(null)
      await refreshDocuments()
      setLibraryNotice(`Đã gỡ văn bản chính sách "${target.filename}" khỏi hệ thống.`)
    } catch (requestError) {
      setDeleteTarget(null)
      setError(
        requestError instanceof Error
          ? requestError.message
          : 'Không thể xóa văn bản chính sách',
      )
    } finally {
      setDeletingId(null)
    }
  }

  const selectedSubject = useMemo(
    () => subjects.find(
      (subject) => subject.subject_id === selectedSubjectId,
    ) ?? null,
    [subjects, selectedSubjectId],
  )
  const visibleDocuments = useMemo(
    () => documents.filter(
      (document) => document.subject_id === selectedSubjectId,
    ),
    [documents, selectedSubjectId],
  )
  const applicableCount = visibleDocuments.filter(
    (document) => isDocumentApplicableNow(document),
  ).length
  const processingCount = visibleDocuments.filter(
    (document) => (
      document.status === 'PROCESSING'
      || document.status === 'UPLOADED'
    ),
  ).length
  const failedCount = visibleDocuments.filter(
    (document) => document.status === 'FAILED',
  ).length
  const awaitingActivationCount = visibleDocuments.filter(
    (document) => (
      document.status === 'INDEXED'
      && !(document.effective_from ?? document.effective_date)
    ),
  ).length
  const filteredDocuments = useMemo(() => {
    const query = docSearch.trim().toLowerCase()
    return visibleDocuments.filter((document) => {
      const matchesQuery = !query || document.filename.toLowerCase().includes(query)
      if (!matchesQuery) return false
      const isApplicable = isDocumentApplicableNow(document)
      const effectiveFrom = document.effective_from ?? document.effective_date
      if (docStatusFilter === 'applicable') return isApplicable
      if (docStatusFilter === 'awaiting_activation') {
        return document.status === 'INDEXED' && !effectiveFrom
      }
      if (docStatusFilter === 'pending') {
        return document.status === 'PROCESSING' || document.status === 'UPLOADED'
      }
      if (docStatusFilter === 'failed') {
        return document.status === 'FAILED'
      }
      if (docStatusFilter === 'inactive') {
        return (
          !isApplicable
          && !(document.status === 'INDEXED' && !effectiveFrom)
          && document.status !== 'PROCESSING'
          && document.status !== 'UPLOADED'
          && document.status !== 'FAILED'
        )
      }
      return true
    })
  }, [visibleDocuments, docSearch, docStatusFilter])

  const currentNavPages = ROLE_PAGES[userRole]

  if (isRestoringSession) {
    return (
      <div className="auth-shell">
        <section className="document-panel login-panel">
          <div className="state-message">
            <strong>Đang kiểm tra phiên đăng nhập...</strong>
            <span>Vui lòng chờ trong giây lát.</span>
          </div>
        </section>
      </div>
    )
  }

  if (!identity) {
    return (
      <div className="auth-shell">
        <div className="auth-split">
          <section className="auth-brand-panel" aria-label="Giới thiệu CloudMentor AI">
            <div className="brand">
              <span className="brand-mark" aria-hidden="true">CM</span>
              <div className="brand-copy">
                <strong>CloudMentor AI</strong>
                <span>Knowledge &amp; Onboarding</span>
              </div>
            </div>

            <div className="auth-brand-body">
              <h1>Quản trị tri thức chính sách &amp; đào tạo hội nhập</h1>
              <p>
                Nền tảng tập trung giúp nhân viên tra cứu quy định có dẫn nguồn chính xác và hoàn thành đánh giá nhận thức nội bộ.
              </p>

              <ul className="auth-highlights">
                <li>
                  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 6 9 17l-5-5" /></svg>
                  <span>Tra cứu theo phiên bản tài liệu đang có hiệu lực</span>
                </li>
                <li>
                  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 6 9 17l-5-5" /></svg>
                  <span>Đối chiếu trực tiếp tên văn bản và vị trí trích dẫn</span>
                </li>
                <li>
                  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 6 9 17l-5-5" /></svg>
                  <span>Biên soạn, chấm điểm và theo dõi tiến độ đào tạo</span>
                </li>
              </ul>
            </div>

            <p className="auth-brand-footer">Doanh nghiệp mẫu · Single-tenant MVP</p>
          </section>

          <section className="document-panel login-panel auth-form-panel">
            <div className="panel-heading">
              <div>
                <h2>Đăng nhập hệ thống</h2>
                <p>
                  Nhập mã nhân viên và mật khẩu được cấp để tiếp tục.
                </p>
              </div>
            </div>

            <form
              className="login-form"
              onSubmit={(event) => void handleLogin(event)}
            >
              <label className="form-field" htmlFor="login-employee-id">
                <span>Mã nhân viên</span>
                <input
                  id="login-employee-id"
                  type="text"
                  autoComplete="username"
                  placeholder="Ví dụ: admin hoặc alice"
                  value={loginEmployeeId}
                  onChange={(event) => setLoginEmployeeId(event.target.value)}
                  required
                />
              </label>

              <label className="form-field" htmlFor="login-password">
                <span>Mật khẩu</span>
                <input
                  id="login-password"
                  type="password"
                  autoComplete="current-password"
                  placeholder="Nhập mật khẩu"
                  value={loginPassword}
                  onChange={(event) => setLoginPassword(event.target.value)}
                  required
                />
              </label>

              {loginError && (
                <div className="error-banner" role="alert">
                  <span>{loginError}</span>
                </div>
              )}

              <button
                className="primary-button login-submit"
                type="submit"
                disabled={isLoggingIn}
              >
                {isLoggingIn ? 'Đang đăng nhập...' : 'Đăng nhập'}
              </button>
            </form>
          </section>
        </div>
      </div>
    )
  }

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">CM</span>
          <div className="brand-copy">
            <strong>CloudMentor</strong>
            <span>Chính sách &amp; Đào tạo</span>
          </div>
        </div>

        <nav aria-label="Điều hướng chức năng">
          {currentNavPages.map((page) => (
            <button
              className={`nav-item ${activePage === page ? 'active' : ''}`}
              type="button"
              aria-current={activePage === page ? 'page' : undefined}
              key={page}
              onClick={() => setActivePage(page)}
            >
              <NavigationIcon type={page} />
              <span>{PAGE_LABELS[page]}</span>
            </button>
          ))}
        </nav>

        <div className="sidebar-footer">
          <div className="sidebar-user-meta">
            <span className="sidebar-avatar" aria-hidden="true">
              {identity.employee_id.slice(0, 1).toUpperCase()}
            </span>
            <div className="sidebar-user-copy">
              <strong>{identity.employee_id}</strong>
              <span>{userRole === 'admin' ? 'Quản trị đào tạo' : 'Nhân viên'}</span>
            </div>
          </div>
          <button
            type="button"
            className="sidebar-logout-button"
            onClick={handleLogout}
          >
            Đăng xuất
          </button>
        </div>
      </aside>

      <div className="workspace">
        <header className="workspace-bar">
          <label className="subject-context" htmlFor="workspace-subject">
            <span>Chuyên mục</span>
            <select
              id="workspace-subject"
              value={selectedSubjectId}
              onChange={(event) => setSelectedSubjectId(event.target.value)}
              disabled={isLoading || subjects.length === 0}
            >
              {subjects.length === 0 ? (
                <option value="">
                  {isLoading ? 'Đang tải...' : 'Chưa có chuyên mục'}
                </option>
              ) : subjects.map((subject) => (
                <option key={subject.subject_id} value={subject.subject_id}>
                  {subject.name}
                </option>
              ))}
            </select>
          </label>

          <button
            type="button"
            className="secondary-button mobile-logout-button"
            onClick={handleLogout}
          >
            Đăng xuất ({identity.employee_id})
          </button>
        </header>
        {logoutError && (
          <div className="workspace-alert-wrap">
            <div className="error-banner" role="alert">{logoutError}</div>
          </div>
        )}

        <main key={activePage === 'library' ? `library-${libraryView}` : activePage} className="main-content page-transition" tabIndex={-1}>
          {error && (
            <div className="error-banner" role="alert">
              <span>{error}</span>
              <button type="button" disabled={isLoading} onClick={() => void refreshWorkspace()}>
                Thử lại
              </button>
            </div>
          )}
          {activePage === 'library' && (
            <>
              <header className="page-header">
                <div>
                  <h1>Kho chính sách</h1>
                  <p>
                    {IS_DEMO_MODE
                      ? 'Khám phá văn bản nội quy và tra cứu chính sách có dẫn nguồn trong phạm vi demo.'
                      : 'Quản lý văn bản nội quy, kiểm soát ngày hiệu lực và trạng thái phiên bản đang áp dụng.'}
                  </p>
                </div>

                <div className="page-header-actions">
                  <button
                    className="secondary-button"
                    type="button"
                    onClick={() => void refreshWorkspace()}
                    disabled={isLoading}
                  >
                    {isLoading ? 'Đang đồng bộ...' : 'Đồng bộ dữ liệu'}
                  </button>
                  {!IS_DEMO_MODE && libraryView === 'sources' && visibleDocuments.length > 0 && (
                    <button
                      className="primary-button"
                      type="button"
                      data-overlay-focus-fallback
                      onClick={() => setIsUploadDrawerOpen(true)}
                    >
                      + Nạp tài liệu
                    </button>
                  )}
                </div>
              </header>

              {!IS_DEMO_MODE && (
                <div className="workspace-tabs" role="tablist" aria-label="Khu vực quản trị văn bản">
                  <button
                    role="tab"
                    aria-selected={libraryView === 'sources'}
                    className={libraryView === 'sources' ? 'active' : ''}
                    type="button"
                    onClick={() => setLibraryView('sources')}
                  >
                    Văn bản & phiên bản áp dụng
                  </button>
                  <button
                    role="tab"
                    aria-selected={libraryView === 'lifecycle'}
                    className={libraryView === 'lifecycle' ? 'active' : ''}
                    type="button"
                    onClick={() => setLibraryView('lifecycle')}
                  >
                    Vòng đời chuyên mục & tái tạo chỉ mục
                  </button>
                </div>
              )}

              {(IS_DEMO_MODE || libraryView === 'sources') ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
                  {libraryNotice && (
                    <p className="form-message success-message" role="status">
                      {libraryNotice}
                    </p>
                  )}

                  {(failedCount > 0 || awaitingActivationCount > 0 || processingCount > 0) && (
                    <div
                      className={`attention-strip ${failedCount > 0 ? 'is-danger' : ''}`}
                      role="status"
                    >
                      <span>
                        <strong>Cần chú ý:</strong>{' '}
                        {[
                          failedCount > 0 ? `${failedCount} tài liệu lỗi chỉ mục` : null,
                          awaitingActivationCount > 0 ? `${awaitingActivationCount} tài liệu đã lập chỉ mục chờ kích hoạt` : null,
                          processingCount > 0 ? `${processingCount} tài liệu đang xử lý` : null,
                        ].filter(Boolean).join(' · ')}.
                      </span>
                      <div className="page-header-actions">
                        {failedCount > 0 && (
                          <button
                            type="button"
                            className="secondary-button"
                            onClick={() => setDocStatusFilter('failed')}
                          >
                            Xem tài liệu lỗi
                          </button>
                        )}
                        {awaitingActivationCount > 0 && (
                          <button
                            type="button"
                            className="secondary-button"
                            onClick={() => setDocStatusFilter('awaiting_activation')}
                          >
                            Xem tài liệu chờ kích hoạt
                          </button>
                        )}
                      </div>
                    </div>
                  )}

                  {visibleDocuments.length > 0 && (
                    <section className="summary-grid" aria-label="Tổng quan văn bản chính sách">
                      <article className="summary-card">
                        <div className="summary-card-head">
                          <span>Văn bản trong chuyên mục</span>
                          <span className="summary-icon" aria-hidden="true">
                            <svg viewBox="0 0 24 24"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><path d="M14 2v6h6" /></svg>
                          </span>
                        </div>
                        <strong>{visibleDocuments.length}</strong>
                        <small>Tệp đã đăng ký trong chuyên mục</small>
                      </article>
                      <article className="summary-card success-card">
                        <div className="summary-card-head">
                          <span>Phiên bản đang áp dụng</span>
                          <span className="summary-icon" aria-hidden="true">
                            <svg viewBox="0 0 24 24"><path d="M20 6 9 17l-5-5" /></svg>
                          </span>
                        </div>
                        <strong>{applicableCount}</strong>
                        <small>Đang hiệu lực cho tra cứu</small>
                      </article>
                      <article className="summary-card processing-card">
                        <div className="summary-card-head">
                          <span>Đang xử lý</span>
                          <span className="summary-icon" aria-hidden="true">
                            <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" /><path d="M12 6v6l4 2" /></svg>
                          </span>
                        </div>
                        <strong>{processingCount}</strong>
                        <small>Đang trích xuất &amp; đồng bộ tìm kiếm</small>
                      </article>
                    </section>
                  )}

                  <section className="document-panel" aria-label="Danh sách văn bản chính sách">
                    <div className="panel-heading overview-heading">
                      <div>
                        <h2>Tài liệu thuộc {selectedSubject?.name ?? 'chuyên mục'}</h2>
                        <p>
                          Chỉ văn bản đã sẵn sàng và đang áp dụng mới được đưa vào phạm vi tra cứu của nhân viên.
                        </p>
                      </div>

                      {visibleDocuments.length > 0 && (
                        <div className="overview-filters">
                          <input
                            type="search"
                            aria-label="Tìm kiếm tài liệu"
                            placeholder="Tìm tên tài liệu..."
                            value={docSearch}
                            onChange={(e) => setDocSearch(e.target.value)}
                          />
                          <select
                            aria-label="Lọc theo trạng thái hiệu lực"
                            value={docStatusFilter}
                            onChange={(e) => setDocStatusFilter(
                              e.target.value as 'all' | 'applicable' | 'awaiting_activation' | 'pending' | 'failed' | 'inactive',
                            )}
                          >
                            <option value="all">Tất cả ({visibleDocuments.length})</option>
                            <option value="applicable">Đang áp dụng ({applicableCount})</option>
                            <option value="awaiting_activation">Chờ kích hoạt ({awaitingActivationCount})</option>
                            <option value="pending">Đang xử lý ({processingCount})</option>
                            <option value="failed">Lỗi chỉ mục ({failedCount})</option>
                            <option value="inactive">Ngừng / Hết hiệu lực</option>
                          </select>
                        </div>
                      )}
                    </div>

                    {isLoading ? (
                      <p className="state-message">Đang tải danh sách văn bản...</p>
                    ) : visibleDocuments.length === 0 ? (
                      <div className="state-message">
                        <strong>Chưa có văn bản chính sách</strong>
                        <span>Nạp tài liệu nội quy đầu tiên để mở phạm vi tra cứu cho chuyên mục này.</span>
                        {!IS_DEMO_MODE && (
                          <div style={{ marginTop: '12px' }}>
                            <button
                              className="primary-button"
                              type="button"
                              onClick={() => setIsUploadDrawerOpen(true)}
                            >
                              + Nạp tài liệu đầu tiên
                            </button>
                          </div>
                        )}
                      </div>
                    ) : filteredDocuments.length === 0 ? (
                      <div className="state-message">
                        <strong>Không có tài liệu phù hợp bộ lọc</strong>
                        <span>Thử xóa từ khóa tìm kiếm hoặc chuyển bộ lọc trạng thái về Tất cả.</span>
                      </div>
                    ) : (
                      <div className="table-wrapper">
                        <table className="responsive-card-table">
                          <thead>
                            <tr>
                              <th>Văn bản chính sách</th>
                              <th>Chương / Phần</th>
                              <th>Khoảng hiệu lực</th>
                              <th>Hiệu lực tra cứu</th>
                              <th>Trạng thái xử lý</th>
                              <th>Ngày nạp</th>
                              {!IS_DEMO_MODE && <th>Thao tác</th>}
                            </tr>
                          </thead>
                          <tbody>
                            {filteredDocuments.map((document) => {
                              const isApplicable = isDocumentApplicableNow(document)
                              const effectiveFrom = document.effective_from ?? document.effective_date
                              const today = new Intl.DateTimeFormat('en-CA').format(new Date())
                              const canActivate = document.status === 'INDEXED' && !effectiveFrom
                              const applicabilityLabel = isApplicable
                                ? 'Đang áp dụng'
                                : !effectiveFrom
                                  ? 'Chưa kích hoạt'
                                  : effectiveFrom > today
                                    ? 'Chưa tới ngày hiệu lực'
                                    : document.effective_until && document.effective_until <= today
                                      ? 'Đã hết hiệu lực'
                                      : 'Ngừng áp dụng'

                              return (
                                <tr
                                  key={document.document_id}
                                  className={highlightedDocumentId === document.document_id ? 'document-row-highlight' : undefined}
                                >
                                  <td data-label="Văn bản chính sách">
                                    <strong>{document.filename}</strong>
                                    <span className="document-type">
                                      {document.file_type.toUpperCase()}
                                    </span>
                                  </td>
                                  <td data-label="Chương / Phần">
                                    <span className="version-pill">
                                      {document.chapter !== null ? `Chương ${document.chapter}` : '—'}
                                    </span>
                                  </td>
                                  <td data-label="Khoảng hiệu lực">
                                    {effectiveFrom ? (
                                      <span>
                                        Từ {effectiveFrom}
                                        {document.effective_until ? ` → ${document.effective_until}` : ''}
                                      </span>
                                    ) : (
                                      <span className="text-muted">Chưa kích hoạt</span>
                                    )}
                                  </td>
                                  <td data-label="Hiệu lực tra cứu">
                                    <span
                                      className={`status ${
                                        isApplicable ? 'status-indexed' : 'status-deleted'
                                      }`}
                                    >
                                      {applicabilityLabel}
                                    </span>
                                  </td>
                                  <td data-label="Trạng thái xử lý">
                                    <span className={`status status-${document.status.toLowerCase()}`}>
                                      {STATUS_LABELS[document.status]}
                                    </span>
                                  </td>
                                  <td data-label="Ngày nạp">{formatDate(document.uploaded_at)}</td>
                                  {!IS_DEMO_MODE && (
                                    <td data-label="Thao tác" className="actions quiz-table-actions">
                                      {canActivate && (
                                        <button
                                          className="secondary-button"
                                          type="button"
                                          disabled={activatingId === document.document_id}
                                          onClick={() => openActivationForm(document)}
                                        >
                                          {activatingId === document.document_id
                                            ? 'Đang kích hoạt...'
                                            : 'Kích hoạt áp dụng'}
                                        </button>
                                      )}
                                      <button
                                        className="danger-button"
                                        type="button"
                                        disabled={deletingId === document.document_id}
                                        onClick={() => setDeleteTarget(document)}
                                      >
                                        {deletingId === document.document_id ? 'Đang xóa...' : 'Xóa'}
                                      </button>
                                    </td>
                                  )}
                                </tr>
                              )
                            })}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </section>
                </div>
              ) : (
                <div>
                  <SubjectLifecyclePanel onLifecycleChanged={handleLifecycleChanged} />
                </div>
              )}

              {!IS_DEMO_MODE && (
                <>
                  <Drawer
                    open={isUploadDrawerOpen}
                    title="Nạp tài liệu chính sách"
                    description="Tài liệu (PDF, TXT, DOCX, tối đa 10 MB) được kiểm tra chất lượng trước khi kích hoạt hiệu lực tra cứu."
                    onClose={() => setIsUploadDrawerOpen(false)}
                  >
                    <UploadPanel
                      embedded
                      subjects={subjects}
                      subjectId={selectedSubjectId}
                      documents={visibleDocuments}
                      onSubjectChange={setSelectedSubjectId}
                      onSubjectCreated={handleSubjectCreated}
                      onUploaded={handleDocumentUploaded}
                    />
                  </Drawer>

                  <ModalDialog
                    open={activationTarget !== null}
                    title="Kích hoạt phiên bản chính sách"
                    description={
                      activationTarget
                        ? `Chọn ngày bắt đầu hiệu lực cho "${activationTarget.filename}".`
                        : undefined
                    }
                    disableClose={activatingId !== null}
                    onClose={() => setActivationTarget(null)}
                  >
                    <form
                      className="overlay-form"
                      onSubmit={(e) => void handleConfirmActivateDocument(e)}
                    >
                      <label className="field" htmlFor="activate-effective-from">
                        <span>Ngày bắt đầu hiệu lực</span>
                        <input
                          id="activate-effective-from"
                          type="date"
                          required
                          value={activationDate}
                          onChange={(e) => setActivationDate(e.target.value)}
                        />
                      </label>
                      <label className="field" htmlFor="activate-supersedes-doc">
                        <span>Thay thế văn bản cũ (tùy chọn)</span>
                        <select
                          id="activate-supersedes-doc"
                          value={activationSupersedesId}
                          onChange={(e) => setActivationSupersedesId(e.target.value)}
                        >
                          <option value="">-- Không thay thế văn bản nào --</option>
                          {activationTarget && visibleDocuments
                            .filter((doc) => {
                              const docFrom = doc.effective_from ?? doc.effective_date
                              return (
                                doc.document_id !== activationTarget.document_id
                                && doc.status === 'INDEXED'
                                && Boolean(docFrom)
                                && !doc.effective_until
                              )
                            })
                            .map((doc) => (
                              <option key={doc.document_id} value={doc.document_id}>
                                {doc.filename} (từ {doc.effective_from ?? doc.effective_date})
                              </option>
                            ))}
                        </select>
                      </label>
                      <div className="overlay-actions">
                        <button
                          className="secondary-button"
                          type="button"
                          disabled={activatingId !== null}
                          onClick={() => setActivationTarget(null)}
                        >
                          Hủy
                        </button>
                        <button
                          className="primary-button"
                          type="submit"
                          disabled={activationTarget !== null && activatingId === activationTarget.document_id}
                        >
                          {activationTarget !== null && activatingId === activationTarget.document_id
                            ? 'Đang kích hoạt...'
                            : 'Xác nhận kích hoạt'}
                        </button>
                      </div>
                    </form>
                  </ModalDialog>

                  <ModalDialog
                    open={deleteTarget !== null}
                    title="Gỡ văn bản chính sách"
                    description={
                      deleteTarget
                        ? `Xác nhận gỡ "${deleteTarget.filename}" khỏi hệ thống.`
                        : undefined
                    }
                    disableClose={deletingId !== null}
                    onClose={() => setDeleteTarget(null)}
                  >
                    <p className="overlay-impact-note">
                      Văn bản sẽ bị gỡ khỏi phạm vi tra cứu hiện hành của nhân viên. Hành động này không thể tự hoàn tác từ bảng tài liệu.
                    </p>
                    <div className="overlay-actions">
                      <button
                        className="secondary-button"
                        type="button"
                        disabled={deletingId !== null}
                        onClick={() => setDeleteTarget(null)}
                      >
                        Hủy
                      </button>
                      <button
                        className="danger-button"
                        type="button"
                        disabled={deletingId !== null}
                        onClick={() => void handleConfirmDelete()}
                      >
                        {deletingId !== null ? 'Đang xóa...' : 'Xác nhận xóa'}
                      </button>
                    </div>
                  </ModalDialog>
                </>
              )}
            </>
          )}

          {activePage === 'authoring' && (
            <>
              <header className="page-header">
                <div>
                  <h1>Biên soạn &amp; Phát hành đề</h1>
                  <p>
                    Tạo đề kiểm tra nháp, gắn câu hỏi với văn bản chính sách nguồn và phát hành cho nhân viên.
                  </p>
                </div>
              </header>
              <OnboardingQuizPanel
                key={`authoring-${selectedSubjectId}`}
                subjectId={selectedSubjectId}
                subjectName={selectedSubject?.name ?? ''}
                documents={visibleDocuments}
                isDemoMode={IS_DEMO_MODE}
                fixedMode="review"
                onAttemptSubmitted={() => setOverviewRefreshKey((k) => k + 1)}
              />
            </>
          )}

          {activePage === 'overview' && (
            <>
              <header className="page-header">
                <div>
                  <h1>Tổng quan đào tạo</h1>
                  <p>
                    Theo dõi tỷ lệ hoàn thành và kết quả bài kiểm tra onboarding của nhân viên.
                  </p>
                </div>
              </header>
              <TrainingOverviewPanel
                subjects={subjects}
                selectedSubjectId={selectedSubjectId}
                refreshKey={overviewRefreshKey}
              />
            </>
          )}

          {activePage === 'chat' && (
            <>
              <header className="page-header chat-page-header">
                <div>
                  <h1>Tra cứu nội quy</h1>
                  <p>
                    Đặt câu hỏi trong phạm vi{' '}
                    <strong>{selectedSubject?.name ?? 'chuyên mục đã chọn'}</strong>
                    {' '}và đối chiếu trực tiếp với văn bản nguồn.
                  </p>
                </div>
              </header>
              <ChatPanel
                key={selectedSubjectId}
                subjectId={selectedSubjectId}
                subjectName={selectedSubject?.name ?? ''}
              />
            </>
          )}

          {activePage === 'quiz' && (
            <>
              <header className="page-header">
                <div>
                  <h1>Làm bài kiểm tra Onboarding</h1>
                  <p>
                    Hoàn thành bài kiểm tra trắc nghiệm theo quy định hiện hành để ghi nhận kết quả đào tạo.
                  </p>
                </div>
              </header>
              <OnboardingQuizPanel
                key={`quiz-${selectedSubjectId}`}
                subjectId={selectedSubjectId}
                subjectName={selectedSubject?.name ?? ''}
                documents={visibleDocuments}
                isDemoMode={IS_DEMO_MODE}
                fixedMode="take"
                onAttemptSubmitted={() => setOverviewRefreshKey((k) => k + 1)}
              />
            </>
          )}

          {activePage === 'my-results' && (
            <>
              <header className="page-header">
                <div>
                  <h1>Kết quả bài làm của tôi</h1>
                  <p>
                    Xem lại điểm số, từng câu đã làm và các điều khoản chính sách cần ôn tập thêm.
                  </p>
                </div>
              </header>
              <MyResultsPanel onGoToQuiz={() => setActivePage('quiz')} />
            </>
          )}
        </main>
      </div>
    </div>
  )
}

export default WorkspaceApp

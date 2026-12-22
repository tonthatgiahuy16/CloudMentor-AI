// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import WorkspaceApp from '../src/WorkspaceApp'
import { readFileSync } from 'node:fs'
import TrainingOverviewPanel from '../src/components/TrainingOverviewPanel'
import MyResultsPanel from '../src/components/MyResultsPanel'
import OnboardingQuizPanel from '../src/components/OnboardingQuizPanel'
import { clearSession, getIdentity, restoreSession } from '../src/services/auth'
import { getSavedDraftQuizzes, saveDraftQuizSession } from '../src/services/onboardingStore'
import { uploadDocument } from '../src/services/api'

let root: Root
const request = vi.fn<typeof fetch>()

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('fetch', request)
  document.body.innerHTML = '<div id="root"></div>'
  root = createRoot(document.getElementById('root')!)
})

afterEach(async () => {
  await act(async () => root.unmount())
  clearSession()
  localStorage.clear()
  vi.unstubAllGlobals()
  request.mockReset()
})

test('login opens employee chat and a protected 401 returns to login', async () => {
  request.mockResolvedValueOnce(new Response(null, { status: 401 }))
    .mockResolvedValueOnce(Response.json({ employee_id: 'alice', role: 'employee' }))
    .mockResolvedValueOnce(Response.json([{ subject_id: 'hr', name: 'HR' }]))
    .mockResolvedValueOnce(Response.json({ applicable_count: 0, total_count: 0 }))
    .mockResolvedValueOnce(new Response(null, { status: 401 }))
  await act(async () => root.render(<WorkspaceApp />))
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
    for (const input of document.querySelectorAll<HTMLInputElement>('.login-form input')) {
      setter.call(input, input.type === 'password' ? 'test-only' : 'alice')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    }
  })
  await act(async () => document.querySelector<HTMLButtonElement>('.login-submit')!.click())
  expect(String(request.mock.calls[1][0])).toMatch(/\/auth\/login$/)
  expect(document.body.textContent).toContain('0 văn bản đang áp dụng trên tổng số 0')
  await act(async () => document.querySelector<HTMLButtonElement>('.prompt-pill')!.click())
  await act(async () => document.querySelector<HTMLButtonElement>('.chat-panel [type=submit]')!.click())
  expect(document.querySelector('.login-form [role=alert]')?.textContent).toContain('hết hạn')
  expect(document.querySelector('.chat-panel')).toBeNull()
})

test('upload reports an indexed document when activation fails', async () => {
  request.mockResolvedValueOnce(Response.json({
    document_id: 'doc-1', filename: 'policy.txt', chunks: 2,
  })).mockResolvedValueOnce(Response.json({
    detail: 'Activation rejected',
  }, { status: 409 }))
  await expect(uploadDocument({
    file: new File(['policy'], 'policy.txt', { type: 'text/plain' }),
    subjectId: 'hr', chapter: null, effectiveDate: '2026-01-01',
    activateImmediately: true,
  })).rejects.toThrow(/policy\.txt.*chưa kích hoạt.*doc-1/)
  expect(request).toHaveBeenCalledTimes(2)
})

test('employee sees counts and dated citations scoped to the selected subject', async () => {
  request.mockImplementation(async input => {
    const url = new URL(String(input))
    switch (url.pathname) {
      case '/auth/me': return Response.json({ employee_id: 'alice', role: 'employee' })
      case '/subjects/': return Response.json([
        { subject_id: 'hr', name: 'HR' }, { subject_id: 'it', name: 'IT' },
      ])
      case '/chat/scope': return url.searchParams.get('subject_id') === 'hr'
        ? Response.json({ applicable_count: 2, total_count: 3 })
        : new Response(null, { status: 503 })
      case '/chat/': return Response.json({
        answer: 'Quy định riêng HR',
        sources: [{
          chunk_id: 'c', document_id: 'd', chunk_index: 0, page: 1,
          source: 'hr.pdf', effective_date: '2026-01-01',
          excerpt: 'Nhân viên nghỉ phép từ 03 ngày cần báo trước ít nhất 03 ngày làm việc.',
        }],
      })
      default: return new Response(null, { status: 500 })
    }
  })
  await act(async () => root.render(<WorkspaceApp />))
  expect(document.body.textContent).toContain('2 văn bản đang áp dụng trên tổng số 3')
  expect(request.mock.calls.some(([url]) => String(url).includes('/documents/'))).toBe(false)
  await act(async () => document.querySelector<HTMLButtonElement>('.prompt-pill')!.click())
  await act(async () => document.querySelector<HTMLButtonElement>('.chat-panel [type=submit]')!.click())
  expect(document.body.textContent).toContain('Hiệu lực: 2026-01-01')
  expect(document.body.textContent).toContain('Quy định riêng HR')
  expect(document.body.textContent).toContain('Nhân viên nghỉ phép từ 03 ngày cần báo trước ít nhất 03 ngày làm việc.')
  await act(async () => {
    const select = document.querySelector<HTMLSelectElement>('#workspace-subject')!
    select.value = 'it'
    select.dispatchEvent(new Event('change', { bubbles: true }))
  })
  expect(document.body.textContent).not.toContain('Quy định riêng HR')
  expect(document.body.textContent).not.toContain('hr.pdf')
  expect(document.querySelector('textarea')!.value).toBe('')
  expect(document.body.textContent).toContain('Không thể tải số lượng văn bản')
  await act(async () => document.querySelector<HTMLButtonElement>('.workspace-bar button')!.click())
  expect(document.querySelector('[role=alert]')?.textContent).toContain('đăng xuất')
  expect(document.querySelector('.workspace-bar [role=alert]')).toBeNull()
})

test('legacy drafts stay unassigned when another user signs in', async () => {
  const key = 'cm_onboarding_draft_quizzes_v1'
  const legacy = JSON.stringify([{ quiz_id: 'old', subject_id: 'hr', status: 'DRAFT', questions: [] }])
  localStorage.setItem(key, legacy)
  request.mockResolvedValueOnce(Response.json({ employee_id: 'new-admin', role: 'admin' }))
  await restoreSession()
  expect(getSavedDraftQuizzes('hr')).toEqual([])
  expect(localStorage.getItem(key)).toBe(legacy)
})

test('an older session restore cannot clear a newer identity', async () => {
  let finish!: (value: Response) => void
  request.mockReturnValueOnce(new Promise<Response>(resolve => { finish = resolve }))
    .mockResolvedValueOnce(Response.json({ employee_id: 'alice', role: 'employee' }))
  const first = restoreSession()
  const latest = await restoreSession()
  expect(latest?.employee_id).toBe('alice')
  finish(new Response(null, { status: 401 }))
  await first
  expect(getIdentity()).toBe(latest)
})

test('sample questions enter the form and need a source before saving', async () => {
  request.mockResolvedValueOnce(Response.json({ employee_id: 'admin', role: 'admin' }))
    .mockResolvedValueOnce(Response.json([]))
    .mockResolvedValueOnce(Response.json({ quiz_id: 'new', subject_id: 'hr', title: 'Sample' }))
    .mockResolvedValueOnce(Response.json({
      question_id: 'a', prompt: 'Sample question', options: [],
      source_document_id: 'doc-1', source_document_version: '2026-01-01',
    }))
  await restoreSession()
  await act(async () => root.render(
    <OnboardingQuizPanel subjectId="hr" subjectName="HR" documents={[{
      document_id: 'doc-1', filename: 'policy.pdf', status: 'INDEXED',
    } as import('../src/types/document').DocumentRecord]} fixedMode="review"
      isDemoMode={false} onAttemptSubmitted={() => {}} />,
  ))
  expect(document.body.textContent).not.toContain('Tạo đề & nạp sẵn')
  expect(document.body.textContent).not.toContain('Nạp nhanh 3 câu hỏi')

  await act(async () => {
    const input = document.querySelector<HTMLInputElement>('#new-quiz-title')!
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'Sample')
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await act(async () => {
    document.querySelector<HTMLFormElement>('.subject-create-form')!
      .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
  })
  await act(async () => document.querySelector<HTMLButtonElement>('.preset-fill-pills button')!.click())
  expect(document.querySelector<HTMLInputElement>('#quiz-q-prompt')!.value).toContain('Khi xin nghỉ phép')
  expect(request.mock.calls.filter(([url]) => String(url).endsWith('/questions'))).toHaveLength(0)

  await act(async () => {
    document.querySelector<HTMLFormElement>('.quiz-author-form')!
      .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
  })
  expect(document.querySelector('[role=alert]')?.textContent).toContain('chọn văn bản chính sách nguồn')
  expect(request.mock.calls.filter(([url]) => String(url).endsWith('/questions'))).toHaveLength(0)

  await act(async () => {
    const select = document.querySelector<HTMLSelectElement>('#quiz-source-doc')!
    select.value = 'doc-1'
    select.dispatchEvent(new Event('change', { bubbles: true }))
  })
  await act(async () => {
    document.querySelector<HTMLFormElement>('.quiz-author-form')!
      .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
  })
  const questions = request.mock.calls.filter(([url]) => String(url).endsWith('/questions'))
  expect(questions).toHaveLength(1)
  expect(JSON.parse(String(questions[0][1]!.body)).source_document_id).toBe('doc-1')
  expect(getSavedDraftQuizzes('hr')[0].questions[0].source_document_id).toBe('doc-1')
  expect(document.querySelectorAll('.draft-preview-item')).toHaveLength(1)
  const publish = Array.from(document.querySelectorAll<HTMLButtonElement>('button'))
    .filter(button => button.textContent.startsWith('Phát hành'))
  expect(publish.length).toBeGreaterThan(0)
  expect(publish.every(button => !button.disabled)).toBe(true)
})

test('blocked browser storage does not prevent session restore or expiry', async () => {
  const blocked = vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
    throw new DOMException('Unavailable', 'SecurityError')
  })
  try {
    request.mockResolvedValueOnce(Response.json({ employee_id: 'alice', role: 'employee' }))
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
    await act(async () => root.render(<WorkspaceApp />))
    expect(document.querySelector('.login-form [role=alert]')?.textContent).toContain('hết hạn')
    expect(getIdentity()).toBeNull()
  } finally {
    blocked.mockRestore()
  }
})

test('a failed quiz switch never leaves the old questions available for submission', async () => {
  const quiz = { quiz_id: 'a', title: 'A', question_count: 1 }
  request.mockResolvedValueOnce(Response.json([quiz, { ...quiz, quiz_id: 'b', title: 'B' }]))
    .mockResolvedValueOnce(Response.json({
      ...quiz, questions: [{ question_id: '1', prompt: 'Old question', options: [] }],
    }))
    .mockResolvedValueOnce(Response.json({ detail: 'Quiz unavailable' }, { status: 503 }))
    .mockResolvedValueOnce(Response.json({
      ...quiz, quiz_id: 'b', questions: [{ question_id: '2', prompt: 'New question', options: [] }],
    }))
  await act(async () => root.render(
    <OnboardingQuizPanel subjectId="hr" subjectName="HR" documents={[]} fixedMode="take"
      isDemoMode={false} onAttemptSubmitted={() => {}} />,
  ))
  expect(document.body.textContent).toContain('Old question')
  await act(async () => {
    const select = document.querySelector('select')!
    select.value = 'b'
    select.dispatchEvent(new Event('change', { bubbles: true }))
  })
  expect(document.body.textContent).not.toContain('Old question')
  expect(document.querySelector('.quiz-submit-button')).toBeNull()
  await act(async () => document.querySelector<HTMLButtonElement>('[role=alert] button')!.click())
  expect(document.body.textContent).toContain('New question')
})

test('late draft creation cannot write to a different administrator account', async () => {
  let finish!: (value: Response) => void
  request.mockResolvedValueOnce(Response.json({ employee_id: 'alice', role: 'admin' }))
    .mockResolvedValueOnce(Response.json([]))
    .mockReturnValueOnce(new Promise<Response>(resolve => { finish = resolve }))
    .mockResolvedValueOnce(Response.json({ employee_id: 'bob', role: 'admin' }))
  await restoreSession()
  await act(async () => root.render(
    <OnboardingQuizPanel subjectId="hr" subjectName="HR" documents={[]} fixedMode="review"
      isDemoMode={false} onAttemptSubmitted={() => {}} />,
  ))
  await act(async () => {
    const input = document.querySelector<HTMLInputElement>('#new-quiz-title')!
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'Sample')
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await act(async () => {
    document.querySelector<HTMLFormElement>('.subject-create-form')!
      .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
  })
  await act(async () => root.render(null))
  clearSession()
  await restoreSession()
  expect(getIdentity()?.employee_id).toBe('bob')
  await act(async () => finish(Response.json({ quiz_id: 'alice-q', subject_id: 'hr', title: 'Sample' })))
  expect(getSavedDraftQuizzes('hr')).toEqual([])
  expect(request.mock.calls.some(([url]) => String(url).endsWith('/questions'))).toBe(false)
})

test('legacy drafts with unlinked questions cannot be published from the table', async () => {
  request.mockResolvedValueOnce(Response.json({ employee_id: 'admin', role: 'admin' }))
    .mockResolvedValueOnce(Response.json([]))
  await restoreSession()
  saveDraftQuizSession({
    quiz_id: 'q', subject_id: 'hr', title: 'Old sample draft', status: 'DRAFT',
    questions: [{ question_id: 'a', prompt: 'Sample', options: [],
      source_document_id: null, source_document_version: null }],
  })
  await act(async () => root.render(
    <OnboardingQuizPanel subjectId="hr" subjectName="HR" documents={[]} fixedMode="review"
      isDemoMode={false} onAttemptSubmitted={() => {}} />,
  ))
  const publish = Array.from(document.querySelectorAll('button')).filter(b => b.textContent.startsWith('Phát hành'))
  expect(publish.length).toBeGreaterThan(0)
  expect(publish.every(button => button.disabled)).toBe(true)
  expect(request.mock.calls.some(([url]) => String(url).endsWith('/publish'))).toBe(false)
})

test('desktop shows only the sidebar logout action', async () => {
  request.mockResolvedValueOnce(Response.json({ employee_id: 'alice', role: 'employee' }))
    .mockResolvedValueOnce(Response.json([]))
  await act(async () => root.render(<WorkspaceApp />))
  const style = document.createElement('style')
  style.textContent = readFileSync('src/WorkspaceApp.css', 'utf8')
  document.body.append(style)
  expect(getComputedStyle(document.querySelector('.sidebar-footer')!).display).toBe('flex')
  expect(getComputedStyle(document.querySelector('.mobile-logout-button')!).display).toBe('none')
})

test('employee can retry a failed workspace load without admin access', async () => {
  request.mockResolvedValueOnce(Response.json({ employee_id: 'alice', role: 'employee' }))
    .mockResolvedValueOnce(Response.json({ detail: 'Tải chuyên mục thất bại' }, { status: 503 }))
    .mockResolvedValueOnce(Response.json([{ subject_id: 'hr', name: 'HR' }]))
    .mockResolvedValueOnce(Response.json({ applicable_count: 2, total_count: 3 }))
  await act(async () => root.render(<WorkspaceApp />))
  expect(document.querySelector('[role=alert]')?.textContent).toContain('Thử lại')
  await act(async () => document.querySelector<HTMLButtonElement>('[role=alert] button')!.click())
  expect(document.querySelector('[role=alert]')).toBeNull()
  expect(document.body.textContent).toContain('2 văn bản đang áp dụng')
  expect(request.mock.calls.some(([url]) => String(url).includes('/documents/'))).toBe(false)
})

test('summary and individual rows agree at the raw 80% threshold', async () => {
  request.mockResolvedValue(Response.json([0, 0.01, 0.796, 0.8, 1].map(score => ({
    score, attempt_id: String(score), answers: [], quiz_title: 'Quiz', employee_id: 'alice',
  }))))
  await act(async () => root.render(<MyResultsPanel onGoToQuiz={() => {}} />))
  const rows = Array.from(document.querySelectorAll('tbody tr'), row => row.textContent)
  expect(rows).toHaveLength(5)
  expect(rows[1]).toContain('1%')
  expect(rows[2]).toMatch(/79,6%.*Dưới mốc \(<80%\)/)
  expect(rows[3]).toMatch(/80%.*Đạt mốc \(≥80%\)/)
  expect(rows[4]).toMatch(/100%.*Đạt mốc \(≥80%\)/)
  expect(document.querySelector('.success-card strong')?.textContent).toBe('2')
  expect(document.querySelector('.processing-card strong')?.textContent).toBe('3')
  await act(async () => document.querySelector<HTMLButtonElement>('tbody tr:nth-child(3) button')!.click())
  expect(document.querySelector('.score-ring-label')?.textContent).toBe('79,6%')
  expect(document.querySelector('.score-ring-box.is-failed')?.getAttribute('aria-label')).toBe('Điểm 79,6%')
  await act(async () => document.querySelector<HTMLButtonElement>('tbody tr:nth-child(4) button')!.click())
  expect(document.querySelector('.score-ring-box.is-passed')?.getAttribute('aria-label')).toBe('Điểm 80%')
})

const subjects = [{ subject_id: 'hr', name: 'HR' }, { subject_id: 'it', name: 'IT' }]

function mockReport() {
  request.mockImplementation(async input => {
    const url = new URL(String(input))
    switch (url.pathname) {
      case '/quizzes/': return Response.json(url.searchParams.get('subject_id') === 'hr'
        ? [{ quiz_id: 'q', title: 'HR policy', question_count: 5 }] : [])
      case '/quizzes/q/overview': return Response.json({
        graded_attempt_count: 2, attempt_count: 3, average_score: 0.6,
      })
      case '/quizzes/q/attempts': return Response.json([
        { attempt_id: '1', employee_id: 'alice', score: 0.8 },
        { attempt_id: '2', employee_id: 'bob', score: 0.4 },
      ])
      default: throw new Error('Unexpected request')
    }
  })
}

test('search narrows detail rows while low-sample totals stay grounded', async () => {
  mockReport()
  await act(async () => root.render(
    <TrainingOverviewPanel subjects={subjects} selectedSubjectId="hr" refreshKey={0} />,
  ))
  await act(async () => {
    const input = document.querySelector('input[type=search]')!
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'alice')
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  expect(document.body.textContent).toContain('alice')
  expect(document.body.textContent).not.toContain('bob')
  expect(document.querySelector('.summary-grid')).toBeNull()
  expect(document.querySelector('.analytics-grid')).toBeNull()
  expect(document.querySelector('.overview-small-sample')?.textContent).toContain('2 bài đã chấm: 1 đạt mốc tham chiếu (≥80%), 1 dưới mốc')
  expect(document.querySelector('.document-panel h2')?.textContent).toBe('Báo cáo theo đề kiểm tra')
})

test('report hides previous data when switching to an unavailable subject', async () => {
  mockReport()
  const renderReport = (id: string) => act(async () => root.render(
    <TrainingOverviewPanel subjects={subjects} selectedSubjectId={id} refreshKey={0} />,
  ))
  await renderReport('hr')
  await act(async () => {
    const select = document.querySelector('select')!
    select.value = 'current'
    select.dispatchEvent(new Event('change', { bubbles: true }))
  })
  expect(document.body.textContent).toContain('HR policy')
  request.mockResolvedValueOnce(new Response(null, { status: 503 }))
  await renderReport('it')
  expect(document.querySelector('[role=alert]')).not.toBeNull()
  expect(document.body.textContent).not.toContain('HR policy')
  expect(document.querySelector('.summary-grid')).toBeNull()
  expect(document.body.textContent).not.toContain('Chưa có đề')
  await act(async () => document.querySelector<HTMLButtonElement>('[role=alert] button')!.click())
  expect(document.querySelector('[role=alert]')).toBeNull()
  expect(document.body.textContent).toContain('Chưa có đề')
})

test('my results shows question prompt, selected/correct options, and source document', async () => {
  request.mockResolvedValue(Response.json([{
    attempt_id: 'att-1',
    quiz_id: 'quiz-1',
    employee_id: 'alice',
    status: 'GRADED',
    score: 0.5,
    correct_count: 1,
    total_questions: 2,
    quiz_title: 'Onboarding Policy',
    subject_id: 'hr',
    subject_name: 'HR',
    answers: [{
      question_id: 'q1',
      selected_option_id: 'opt-a',
      correct_option_id: 'opt-b',
      is_correct: false,
      question_prompt: 'Nghỉ phép cần báo trước bao lâu?',
      selected_option_text: '24 giờ',
      correct_option_text: '03 ngày làm việc',
      source_document_id: '12345678-1234-1234-1234-123456789abc',
      source_document_filename: 'hr-policy.pdf',
      source_document_version: '12345678-1234-1234-1234-123456789abc',
    }],
  }]))
  await act(async () => root.render(<MyResultsPanel onGoToQuiz={() => {}} />))
  expect(document.body.textContent).toContain('Nghỉ phép cần báo trước bao lâu?')
  expect(document.body.textContent).toContain('24 giờ')
  expect(document.body.textContent).toContain('03 ngày làm việc')
  expect(document.body.textContent).toContain('hr-policy.pdf (bản 12345678)')
})

test('admin document table shows chapter labels and only activates unactivated documents', async () => {
  request.mockImplementation(async input => {
    const url = new URL(String(input))
    switch (url.pathname) {
      case '/auth/me': return Response.json({ employee_id: 'admin', role: 'admin' })
      case '/subjects/': return Response.json([{ subject_id: 'hr', name: 'HR' }])
      case '/documents/': return Response.json([
        {
          document_id: 'doc-expired',
          subject_id: 'hr',
          filename: 'old.pdf',
          file_type: 'pdf',
          chapter: 2,
          status: 'INDEXED',
          uploaded_at: '2026-01-01T00:00:00Z',
          indexed_at: '2026-01-01T00:00:00Z',
          effective_from: '2025-01-01',
          effective_until: '2025-12-31',
          is_current: false,
        },
        {
          document_id: 'doc-draft',
          subject_id: 'hr',
          filename: 'new.pdf',
          file_type: 'pdf',
          chapter: null,
          status: 'INDEXED',
          uploaded_at: '2026-02-01T00:00:00Z',
          indexed_at: '2026-02-01T00:00:00Z',
          effective_from: null,
          effective_until: null,
          is_current: false,
        },
      ])
      default: return new Response(null, { status: 404 })
    }
  })
  await act(async () => root.render(<WorkspaceApp />))
  const rows = Array.from(document.querySelectorAll('tbody tr'))
  expect(rows).toHaveLength(2)
  expect(rows[0].textContent).toContain('Chương 2')
  expect(rows[0].textContent).not.toContain('v2.0')
  expect(rows[0].textContent).toContain('Đã hết hiệu lực')
  expect(rows[0].textContent).not.toContain('Kích hoạt áp dụng')
  expect(rows[1].textContent).toContain('—')
  expect(rows[1].textContent).not.toContain('v1.0')
  expect(rows[1].textContent).toContain('Kích hoạt áp dụng')
})

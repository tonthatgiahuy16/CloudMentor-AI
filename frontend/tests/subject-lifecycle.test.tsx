// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import SubjectLifecyclePanel from '../src/components/SubjectLifecyclePanel'
import { getSubjects, getSubjectTrash } from '../src/services/api'

vi.mock('../src/services/api', () => ({
  deleteSubject: vi.fn(),
  getSubjects: vi.fn(),
  getSubjectTrash: vi.fn(),
  restoreSubject: vi.fn(),
}))

let root: Root

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.mocked(getSubjects).mockResolvedValue([{ subject_id: 'hr', name: 'Nhân sự' }])
  vi.mocked(getSubjectTrash).mockResolvedValue([])
  document.body.innerHTML = '<div id="root"></div>'
  root = createRoot(document.getElementById('root')!)
})

afterEach(async () => {
  await act(async () => root.unmount())
  vi.clearAllMocks()
  vi.unstubAllGlobals()
})

test('withdrawing a subject opens one confirmation and restores focus on cancel', async () => {
  await act(async () => root.render(
    <SubjectLifecyclePanel onLifecycleChanged={async () => {}} />,
  ))

  const trigger = document.querySelector<HTMLButtonElement>('.subject-card .danger-button')!
  trigger.focus()
  await act(async () => trigger.click())

  expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(1)
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain('Nhân sự')

  await act(async () => {
    document.querySelector<HTMLButtonElement>('[role="dialog"] .secondary-button')!.click()
  })

  expect(document.querySelector('.overlay-backdrop.is-closing')).not.toBeNull()
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 220)) })

  expect(document.querySelector('[role="dialog"]')).toBeNull()
  expect(document.activeElement).toBe(trigger)
  expect(document.body.style.overflow).toBe('')
})

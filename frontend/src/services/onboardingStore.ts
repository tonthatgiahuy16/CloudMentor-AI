import type { DocumentRecord } from '../types/document'

const DRAFT_QUIZ_CACHE_KEY = 'cm_onboarding_draft_quizzes_v1'

let draftCacheOwner: string | null = null

function getDraftCacheKey(): string | null {
  return draftCacheOwner
    ? `${DRAFT_QUIZ_CACHE_KEY}:${encodeURIComponent(draftCacheOwner)}`
    : null
}

export function setDraftCacheOwner(employeeId: string | null): void {
  // Unscoped legacy drafts have no verifiable owner. Leave them untouched.
  draftCacheOwner = employeeId
}

export interface DraftQuizSession {
  quiz_id: string
  subject_id: string
  title: string
  status: 'DRAFT' | 'PUBLISHED'
  questions: {
    question_id: string
    prompt: string
    options: { option_id: string; text: string; position: number }[]
    source_document_id: string | null
    source_document_version: string | null
  }[]
}

function readJsonStorage<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key)
    if (!raw) return fallback
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

function writeJsonStorage<T>(key: string, value: T): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // Ignore storage quota errors
  }
}

export function isDocumentApplicableNow(document: DocumentRecord): boolean {
  if (document.is_current !== undefined) {
    return Boolean(document.is_current)
  }

  if (document.status !== 'INDEXED') return false
  const effectiveFrom = document.effective_from ?? document.effective_date
  if (!effectiveFrom) return false

  const today = new Intl.DateTimeFormat('en-CA').format(new Date())
  if (effectiveFrom > today) return false
  if (document.effective_until && document.effective_until <= today) {
    return false
  }

  return true
}

export function getSavedDraftQuizzes(subjectId: string): DraftQuizSession[] {
  const key = getDraftCacheKey()
  if (!key) return []
  const all = readJsonStorage<DraftQuizSession[]>(key, [])
  return all.filter((q) => q.subject_id === subjectId && q.status === 'DRAFT')
}

export function saveDraftQuizSession(session: DraftQuizSession): void {
  const key = getDraftCacheKey()
  if (!key) return
  const all = readJsonStorage<DraftQuizSession[]>(key, [])
  const filtered = all.filter((q) => q.quiz_id !== session.quiz_id)
  writeJsonStorage(key, [session, ...filtered])
}

export function removeDraftQuizSession(quizId: string): void {
  const key = getDraftCacheKey()
  if (!key) return
  const all = readJsonStorage<DraftQuizSession[]>(key, [])
  writeJsonStorage(
    key,
    all.filter((q) => q.quiz_id !== quizId),
  )
}

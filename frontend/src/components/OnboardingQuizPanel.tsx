import { formatScore, hasPassed } from '../services/score'
import { type FormEvent, useEffect, useState } from 'react'

import {
  addQuestionToQuiz,
  createDraftQuiz,
  getPublishedQuizDetail,
  getPublishedQuizzes,
  publishDraftQuiz,
  startQuizAttempt,
  submitQuizAttempt,
} from '../services/api'
import {
  type DraftQuizSession,
  getSavedDraftQuizzes,
  removeDraftQuizSession,
  saveDraftQuizSession,
} from '../services/onboardingStore'
import { getIdentity } from '../services/auth'
import type { DocumentRecord } from '../types/document'
import type {
  AttemptResult,
  QuizPublic,
  QuizSummary,
} from '../types/quiz'

interface OnboardingQuizPanelProps {
  subjectId: string
  subjectName: string
  documents: DocumentRecord[]
  isDemoMode: boolean
  onAttemptSubmitted: () => void
  fixedMode?: 'take' | 'review'
}

type QuizTabMode = 'take' | 'review'

const POSITION_KEYS = ['A', 'B', 'C', 'D']

const SAMPLE_ONBOARDING_PRESETS = [
  {
    prompt:
      'Khi xin nghỉ phép từ 03 ngày làm việc liên tiếp trở lên, nhân viên cần gửi đơn và được quản lý phê duyệt trước bao lâu?',
    options: [
      { text: 'Trước ít nhất 24 giờ', is_correct: false },
      { text: 'Trước ít nhất 03 ngày làm việc', is_correct: true },
      { text: 'Trước ít nhất 07 ngày làm việc', is_correct: false },
      { text: 'Không cần báo trước nếu đã bàn giao xong', is_correct: false },
    ],
  },
  {
    prompt:
      'Theo quy định bảo mật, mật khẩu tài khoản doanh nghiệp bắt buộc có độ dài tối thiểu bao nhiêu ký tự và đổi định kỳ mấy ngày một lần?',
    options: [
      { text: 'Tối thiểu 8 ký tự, đổi định kỳ 30 ngày một lần', is_correct: false },
      { text: 'Tối thiểu 10 ký tự, đổi định kỳ 60 ngày một lần', is_correct: false },
      { text: 'Tối thiểu 12 ký tự, đổi định kỳ 90 ngày một lần', is_correct: true },
      { text: 'Tối thiểu 16 ký tự, không bắt buộc đổi nếu có 2FA', is_correct: false },
    ],
  },
  {
    prompt:
      'Sau khi hoàn thành 02 tháng thử việc, nhân viên chính thức được phép làm việc từ xa (Work From Home) tối đa bao nhiêu ngày mỗi tuần?',
    options: [
      { text: 'Tối đa 02 ngày mỗi tuần', is_correct: true },
      { text: 'Tối đa 03 ngày mỗi tuần', is_correct: false },
      { text: 'Tối đa 01 ngày mỗi tuần', is_correct: false },
      { text: 'Không giới hạn số ngày làm việc từ xa', is_correct: false },
    ],
  },
]

function OnboardingQuizPanel({
  subjectId,
  subjectName,
  documents,
  isDemoMode,
  onAttemptSubmitted,
  fixedMode,
}: OnboardingQuizPanelProps) {
  const [internalMode, setInternalMode] = useState<QuizTabMode>(
    fixedMode ?? 'take',
  )
  const mode = fixedMode ?? internalMode
  const session = getIdentity()

  const [publishedQuizzes, setPublishedQuizzes] = useState<QuizSummary[]>([])
  const [selectedQuizId, setSelectedQuizId] = useState('')
  const [activeQuiz, setActiveQuiz] = useState<QuizPublic | null>(null)
  const [isLoadingQuizzes, setIsLoadingQuizzes] = useState(false)
  const [isLoadingQuizDetail, setIsLoadingQuizDetail] = useState(false)

  // Employee Quiz-taking state
  const [selectedOptionMap, setSelectedOptionMap] = useState<
    Record<string, string>
  >({})
  const [submittedResult, setSubmittedResult] = useState<AttemptResult | null>(
    null,
  )
  const [isSubmittingAttempt, setIsSubmittingAttempt] = useState(false)
  const [takeError, setTakeError] = useState<string | null>(null)
  const [listRetry, setListRetry] = useState(0)
  const [detailRetry, setDetailRetry] = useState(0)

  // Admin / Reviewer Quiz-authoring state
  const [draftQuizzes, setDraftQuizzes] = useState<DraftQuizSession[]>(() =>
    getSavedDraftQuizzes(subjectId),
  )
  const [selectedDraftQuizId, setSelectedDraftQuizId] = useState(
    () => getSavedDraftQuizzes(subjectId)[0]?.quiz_id ?? '',
  )
  const [newQuizTitle, setNewQuizTitle] = useState('')
  const [isCreatingQuiz, setIsCreatingQuiz] = useState(false)
  const [isPublishingQuiz, setIsPublishingQuiz] = useState(false)

  // Question Authoring inside selected draft quiz
  const [questionPrompt, setQuestionPrompt] = useState('')
  const [optionA, setOptionA] = useState('')
  const [optionB, setOptionB] = useState('')
  const [optionC, setOptionC] = useState('')
  const [optionD, setOptionD] = useState('')
  const [correctIndex, setCorrectIndex] = useState<number>(0)
  const [sourceDocId, setSourceDocId] = useState('')
  const [isAddingQuestion, setIsAddingQuestion] = useState(false)
  const [authorFeedback, setAuthorFeedback] = useState<string | null>(null)
  const [authorError, setAuthorError] = useState<string | null>(null)
  const authorBusy = isCreatingQuiz || isAddingQuestion || isPublishingQuiz

  async function loadQuizzesForSubject(targetSubjectId: string) {
    if (!targetSubjectId) {
      setPublishedQuizzes([])
      setSelectedQuizId('')
      setActiveQuiz(null)
      return
    }

    setIsLoadingQuizzes(true)
    setTakeError(null)

    try {
      const list = await getPublishedQuizzes(targetSubjectId)
      setPublishedQuizzes(list)
      setSelectedQuizId((currentId) => (
        list.some((item) => item.quiz_id === currentId)
          ? currentId
          : list[0]?.quiz_id ?? ''
      ))
    } catch (requestError) {
      setTakeError(
        requestError instanceof Error
          ? requestError.message
          : 'Không thể tải danh sách đề kiểm tra đã phát hành',
      )
    } finally {
      setIsLoadingQuizzes(false)
    }
  }

  useEffect(() => {
    let isMounted = true

    async function fetchInitialQuizzes() {
      if (!subjectId) return
      setTakeError(null)
      setIsLoadingQuizzes(true)
      try {
        const list = await getPublishedQuizzes(subjectId)
        if (isMounted) {
          setPublishedQuizzes(list)
          setSelectedQuizId(list[0]?.quiz_id ?? '')
        }
      } catch (requestError) {
        if (isMounted) {
          setTakeError(
            requestError instanceof Error
              ? requestError.message
              : 'Không thể tải danh sách đề kiểm tra đã phát hành',
          )
        }
      } finally {
        if (isMounted) {
          setIsLoadingQuizzes(false)
        }
      }
    }

    void fetchInitialQuizzes()

    return () => {
      isMounted = false
    }
  }, [subjectId, listRetry])

  useEffect(() => {
    let isMounted = true

    async function loadDetail() {
      if (!selectedQuizId) {
        setActiveQuiz(null)
        return
      }

      setIsLoadingQuizDetail(true)
      setActiveQuiz(null)
      setTakeError(null)

      try {
        const detail = await getPublishedQuizDetail(selectedQuizId)
        if (isMounted) {
          setActiveQuiz(detail)
          setSelectedOptionMap({})
          setSubmittedResult(null)
        }
      } catch (requestError) {
        if (isMounted) {
          setTakeError(
            requestError instanceof Error
              ? requestError.message
              : 'Không thể tải chi tiết câu hỏi của đề kiểm tra',
          )
        }
      } finally {
        if (isMounted) {
          setIsLoadingQuizDetail(false)
        }
      }
    }

    void loadDetail()

    return () => {
      isMounted = false
    }
  }, [selectedQuizId, detailRetry])

  const activeDraft = draftQuizzes.find(
    (item) => item.quiz_id === selectedDraftQuizId,
  ) ?? null
  const unlinkedQuestionCount = activeDraft
    ? activeDraft.questions.filter((q) => !q.source_document_id).length
    : 0
  const hasUnlinkedQuestions = unlinkedQuestionCount > 0

  function handleSelectOption(questionId: string, optionId: string) {
    if (submittedResult) return
    setSelectedOptionMap((prev) => ({
      ...prev,
      [questionId]: optionId,
    }))
    setTakeError(null)
  }

  async function handleSubmitAttempt(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()

    if (!activeQuiz || activeQuiz.quiz_id !== selectedQuizId || isSubmittingAttempt) return

    const unansweredCount = activeQuiz.questions.filter(
      (q) => !selectedOptionMap[q.question_id],
    ).length

    if (unansweredCount > 0) {
      setTakeError(
        `Bạn còn ${unansweredCount} câu hỏi chưa chọn đáp án. Vui lòng hoàn thành tất cả câu hỏi.`,
      )
      return
    }

    setIsSubmittingAttempt(true)
    setTakeError(null)

    try {
      const attemptStart = await startQuizAttempt(
        activeQuiz.quiz_id,
      )
      if (getIdentity() !== session) return
      const answersPayload = activeQuiz.questions.map((question) => ({
        question_id: question.question_id,
        option_id: selectedOptionMap[question.question_id],
      }))

      const result = await submitQuizAttempt(
        attemptStart.attempt_id,
        answersPayload,
      )

      setSubmittedResult(result)
      onAttemptSubmitted()
    } catch (requestError) {
      setTakeError(
        requestError instanceof Error
          ? requestError.message
          : 'Không thể nộp bài kiểm tra. Vui lòng thử lại.',
      )
    } finally {
      setIsSubmittingAttempt(false)
    }
  }

  function handleResetAttempt() {
    setSelectedOptionMap({})
    setSubmittedResult(null)
    setTakeError(null)
  }

  async function handleCreateDraftQuiz(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setAuthorFeedback(null)
    setAuthorError(null)

    const trimmedTitle = newQuizTitle.trim()
    if (!trimmedTitle) {
      setAuthorError('Vui lòng nhập tiêu đề đề kiểm tra onboarding.')
      return
    }

    setIsCreatingQuiz(true)
    try {
      const created = await createDraftQuiz(subjectId, trimmedTitle)
      if (getIdentity() !== session) return
      const draftSession: DraftQuizSession = {
        quiz_id: created.quiz_id,
        subject_id: created.subject_id,
        title: created.title,
        status: 'DRAFT',
        questions: [],
      }
      saveDraftQuizSession(draftSession)
      const nextDrafts = getSavedDraftQuizzes(subjectId)
      setDraftQuizzes(nextDrafts)
      setSelectedDraftQuizId(created.quiz_id)
      setNewQuizTitle('')
      setAuthorFeedback(
        `Đã khởi tạo đề nháp "${created.title}". Hãy thêm câu hỏi gắn nguồn văn bản rồi bấm Phát hành.`,
      )
    } catch (requestError) {
      setAuthorError(
        requestError instanceof Error
          ? requestError.message
          : 'Không thể tạo đề kiểm tra nháp',
      )
    } finally {
      setIsCreatingQuiz(false)
    }
  }

  async function handleAddQuestion(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setAuthorFeedback(null)
    setAuthorError(null)

    if (!activeDraft) {
      setAuthorError('Vui lòng chọn hoặc tạo một đề kiểm tra nháp trước.')
      return
    }

    if (
      !questionPrompt.trim()
      || !optionA.trim()
      || !optionB.trim()
      || !optionC.trim()
      || !optionD.trim()
    ) {
      setAuthorError('Vui lòng nhập đầy đủ nội dung câu hỏi và 4 phương án lựa chọn.')
      return
    }

    if (!sourceDocId) {
      setAuthorError('Vui lòng chọn văn bản chính sách nguồn cho câu hỏi trước khi thêm vào đề.')
      return
    }

    setIsAddingQuestion(true)

    try {
      const optionTexts = [optionA, optionB, optionC, optionD]
      const createdQuestion = await addQuestionToQuiz(activeDraft.quiz_id, {
        prompt: questionPrompt.trim(),
        options: optionTexts.map((text, idx) => ({
          text: text.trim(),
          is_correct: idx === correctIndex,
        })),
        source_document_id: sourceDocId || null,
        source_document_version: null,
      })

      if (getIdentity() !== session) return
      const updatedDraft: DraftQuizSession = {
        ...activeDraft,
        questions: [...activeDraft.questions, createdQuestion],
      }
      saveDraftQuizSession(updatedDraft)
      setDraftQuizzes(getSavedDraftQuizzes(subjectId))

      setQuestionPrompt('')
      setOptionA('')
      setOptionB('')
      setOptionC('')
      setOptionD('')
      setCorrectIndex(0)
      setAuthorFeedback(
        `Đã thêm câu hỏi thứ ${updatedDraft.questions.length} vào đề "${activeDraft.title}".`,
      )
    } catch (requestError) {
      setAuthorError(
        requestError instanceof Error
          ? requestError.message
          : 'Không thể thêm câu hỏi vào đề kiểm tra',
      )
    } finally {
      setIsAddingQuestion(false)
    }
  }

  function handleFillPresetIntoForm(index: number) {
    const preset = SAMPLE_ONBOARDING_PRESETS[index]
    if (!preset) return
    setQuestionPrompt(preset.prompt)
    setOptionA(preset.options[0]?.text ?? '')
    setOptionB(preset.options[1]?.text ?? '')
    setOptionC(preset.options[2]?.text ?? '')
    setOptionD(preset.options[3]?.text ?? '')
    const correctIdx = preset.options.findIndex((o) => o.is_correct)
    setCorrectIndex(correctIdx >= 0 ? correctIdx : 0)
    setSourceDocId('')
    setAuthorError(null)
    setAuthorFeedback(
      `Đã điền câu hỏi mẫu ${index + 1} vào form. Bạn có thể kiểm tra và bấm "+ Thêm câu hỏi vào đề nháp".`,
    )
  }

  async function handlePublishDraft(quizId: string) {
    setAuthorFeedback(null)
    setAuthorError(null)
    const targetDraft = draftQuizzes.find((item) => item.quiz_id === quizId)
    if (targetDraft && targetDraft.questions.some((q) => !q.source_document_id)) {
      setAuthorError('Mỗi câu hỏi trong đề phải được gắn văn bản chính sách nguồn trước khi phát hành.')
      return
    }
    setIsPublishingQuiz(true)

    try {
      await publishDraftQuiz(quizId)
      if (getIdentity() !== session) return
      removeDraftQuizSession(quizId)
      const nextDrafts = getSavedDraftQuizzes(subjectId)
      setDraftQuizzes(nextDrafts)
      setSelectedDraftQuizId(nextDrafts[0]?.quiz_id ?? '')
      await loadQuizzesForSubject(subjectId)
      setAuthorFeedback(
        'Đã phát hành đề kiểm tra chính thức! Nhân viên mới có thể làm bài ngay ở khu vực Nhân viên.',
      )
    } catch (requestError) {
      setAuthorError(
        requestError instanceof Error
          ? requestError.message
          : 'Không thể phát hành đề kiểm tra (cần ít nhất 1 câu hỏi hợp lệ).',
      )
    } finally {
      setIsPublishingQuiz(false)
    }
  }

  function resolveDocumentLabel(docId: string | null): string {
    if (!docId) return 'Chưa gắn văn bản'
    const found = documents.find((d) => d.document_id === docId)
    return found ? found.filename : `Doc ID: ${docId.slice(0, 8)}...`
  }

  return (
    <div className="quiz-workspace">
      {!isDemoMode && !fixedMode && (
        <div className="workspace-tabs" role="tablist" aria-label="Chế độ kiểm tra chính sách">
          <button
            role="tab"
            type="button"
            aria-selected={mode === 'take'}
            className={mode === 'take' ? 'active' : ''}
            onClick={() => setInternalMode('take')}
          >
            Nhân viên làm bài ({publishedQuizzes.length} đề đang mở)
          </button>
          <button
            role="tab"
            type="button"
            aria-selected={mode === 'review'}
            className={mode === 'review' ? 'active' : ''}
            onClick={() => setInternalMode('review')}
          >
            Biên soạn & Phát hành đề ({draftQuizzes.length} bản nháp)
          </button>
        </div>
      )}

      {mode === 'take' ? (
        <div className="quiz-take-container">
          <div className="chat-scope-banner quiz-scope-banner">
            <div className="chat-scope-copy">
              <span>Bài kiểm tra onboarding</span>
              <strong>{subjectName || 'Chưa chọn chuyên mục'}</strong>
              <p>
                Chỉ các đề kiểm tra đã phát hành mới hiển thị cho nhân viên.
              </p>
            </div>
            {publishedQuizzes.length > 0 && (
              <div className="quiz-selector-box">
                <label htmlFor="published-quiz-select">Chọn đề kiểm tra</label>
                <select
                  id="published-quiz-select"
                  value={selectedQuizId}
                  onChange={(e) => setSelectedQuizId(e.target.value)}
                  disabled={isLoadingQuizzes || isSubmittingAttempt}
                >
                  {publishedQuizzes.map((q) => (
                    <option key={q.quiz_id} value={q.quiz_id}>
                      {q.title} ({q.question_count} câu)
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          {isLoadingQuizzes || isLoadingQuizDetail ? (
            <section className="document-panel">
              <div className="state-message">
                <strong>Đang tải đề kiểm tra chính sách...</strong>
                <span>Đang đồng bộ câu hỏi từ hệ thống.</span>
              </div>
            </section>
          ) : !activeQuiz && takeError ? (
            <div className="error-banner" role="alert">
              <span>{takeError}</span>
              <button type="button" onClick={() => {
                if (selectedQuizId) setDetailRetry(value => value + 1)
                else setListRetry(value => value + 1)
              }}>Thử lại</button>
            </div>
          ) : !activeQuiz || activeQuiz.questions.length === 0 ? (
            <section className="document-panel">
              <div className="state-message">
                <strong>Chưa có đề kiểm tra nào được phát hành cho chuyên mục này</strong>
                <span>
                  Người phụ trách đào tạo cần tạo đề và duyệt câu hỏi trước khi nhân viên mới có thể làm bài.
                </span>
              </div>
            </section>
          ) : submittedResult ? (() => {
            const displayScore = formatScore(submittedResult.score)
            const isPassed = hasPassed(submittedResult.score)

            return (
              <section className="quiz-result-panel" aria-live="polite">
                <div className="summary-grid quiz-score-summary">
                  <article className="summary-card">
                    <div className="summary-card-head">
                      <span>Nhân viên thực hiện</span>
                      <span className="summary-icon" aria-hidden="true">
                        <svg viewBox="0 0 24 24"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" /><circle cx="12" cy="7" r="4" /></svg>
                      </span>
                    </div>
                    <strong className="quiz-employee-title">{submittedResult.employee_id}</strong>
                    <small>Mã lượt làm: {submittedResult.attempt_id.slice(0, 8)}</small>
                  </article>
                  <article className="summary-card success-card">
                    <div className="summary-card-head">
                      <span>Điểm số đạt được</span>
                      <span className="summary-icon" aria-hidden="true">
                        <svg viewBox="0 0 24 24"><path d="M20 6 9 17l-5-5" /></svg>
                      </span>
                    </div>
                    <strong>{displayScore}</strong>
                    <small>
                      Đúng {submittedResult.correct_count} / {submittedResult.total_questions} câu hỏi
                    </small>
                  </article>
                  <article className="summary-card processing-card">
                    <div className="summary-card-head">
                      <span>Mốc tham chiếu (Demo ≥80%)</span>
                      <span className="summary-icon" aria-hidden="true">
                        <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" /><path d="M12 6v6l4 2" /></svg>
                      </span>
                    </div>
                    <strong className={isPassed ? 'quiz-pass-text' : 'quiz-fail-text'}>
                      {isPassed ? 'ĐẠT MỐC THAM CHIẾU' : 'DƯỚI MỐC THAM CHIẾU'}
                    </strong>
                    <small>Không thay thế kết luận tuân thủ · Lưu: {submittedResult.status}</small>
                  </article>
                </div>

                <div className="quiz-review-list">
                  <div className="panel-heading">
                    <div>
                      <span className="panel-kicker">Chi tiết kết quả & đối chiếu nguồn</span>
                      <h2>Đáp án và văn bản chính sách dẫn chiếu</h2>
                    </div>
                    <button
                      className="secondary-button"
                      type="button"
                      onClick={handleResetAttempt}
                    >
                      Làm lượt mới
                    </button>
                  </div>

                  <ol className="quiz-graded-items">
                    {activeQuiz.questions.map((q, index) => {
                      const answerOutcome = submittedResult.answers.find(
                        (a) => a.question_id === q.question_id,
                      )
                      const isCorrect = answerOutcome?.is_correct ?? false
                      const pickedOption = q.options.find(
                        (o) => o.option_id === answerOutcome?.selected_option_id,
                      )
                      const rightOption = q.options.find(
                        (o) => o.option_id === answerOutcome?.correct_option_id,
                      )

                      return (
                        <li
                          key={q.question_id}
                          className={`quiz-graded-card ${isCorrect ? 'is-correct' : 'is-wrong'}`}
                        >
                          <div className="quiz-graded-header">
                            <span className="quiz-question-number">Câu {index + 1}</span>
                            <span className={`status ${isCorrect ? 'status-indexed' : 'status-failed'}`}>
                              {isCorrect ? 'Chính xác' : 'Chưa đúng'}
                            </span>
                          </div>
                          <p className="quiz-graded-question">{q.prompt}</p>
                          <div className="quiz-graded-meta">
                            <span>
                              Bạn chọn:{' '}
                              <strong>
                                {pickedOption ? pickedOption.text : 'Không xác định'}
                              </strong>
                            </span>
                            {!isCorrect && rightOption && (
                              <span>
                                Đáp án đúng:{' '}
                                <strong>{rightOption.text}</strong>
                              </span>
                            )}
                          </div>
                          <div className="quiz-source-pill">
                            <span>Nguồn đối chiếu:</span>
                            <strong>{resolveDocumentLabel(q.source_document_id)}</strong>
                            {q.source_document_id && (
                              <code title={q.source_document_id}>
                                Bản {q.source_document_id.slice(0, 8)}
                              </code>
                            )}
                          </div>
                        </li>
                      )
                    })}
                  </ol>
                </div>
              </section>
            )
          })() : (
            <form className="quiz-take-form" onSubmit={(e) => void handleSubmitAttempt(e)}>
              <div className="quiz-employee-card">
                <div className="quiz-employee-bar">
                  <div className="field">
                    <span>Người làm bài</span>
                    <strong>
                      {session?.employee_id ?? 'Phiên đăng nhập hiện tại'}
                    </strong>
                  </div>
                  <div className="quiz-progress-box">
                    <span>Tiến độ trả lời</span>
                    <strong>
                      {Object.keys(selectedOptionMap).length} / {activeQuiz.questions.length} câu
                    </strong>
                  </div>
                </div>
                <div
                  className="quiz-progress-track"
                  role="progressbar"
                  aria-valuenow={Object.keys(selectedOptionMap).length}
                  aria-valuemin={0}
                  aria-valuemax={activeQuiz.questions.length}
                >
                  <div
                    className="quiz-progress-fill"
                    style={{
                      width: `${
                        activeQuiz.questions.length > 0
                          ? Math.round((Object.keys(selectedOptionMap).length / activeQuiz.questions.length) * 100)
                          : 0
                      }%`,
                    }}
                  />
                </div>
                <div className="quiz-navigator" aria-label="Điều hướng nhanh câu hỏi">
                  <span className="quiz-navigator-label">Câu hỏi:</span>
                  <div className="quiz-navigator-pills">
                    {activeQuiz.questions.map((q, index) => {
                      const isAnswered = Boolean(selectedOptionMap[q.question_id])
                      return (
                        <button
                          key={q.question_id}
                          type="button"
                          className={`quiz-nav-pill ${isAnswered ? 'is-answered' : ''}`}
                          onClick={() => {
                            document
                              .getElementById(`quiz-question-${index + 1}`)
                              ?.scrollIntoView({ behavior: 'smooth', block: 'center' })
                          }}
                        >
                          {index + 1}
                        </button>
                      )
                    })}
                  </div>
                </div>
              </div>

              {takeError && (
                <p className="form-message error-message" role="alert">
                  {takeError}
                </p>
              )}

              <ol className="quiz-question-list">
                {activeQuiz.questions.map((q, index) => {
                  const chosenOptionId = selectedOptionMap[q.question_id]

                  return (
                    <li
                      key={q.question_id}
                      id={`quiz-question-${index + 1}`}
                      className="quiz-question-card"
                    >
                      <div className="quiz-question-top">
                        <span className="quiz-question-number">Câu {index + 1}</span>
                        <span className="quiz-lineage-tag">
                          Nguồn: {resolveDocumentLabel(q.source_document_id)}
                          {q.source_document_id ? ` · Bản ${q.source_document_id.slice(0, 8)}` : ''}
                        </span>
                      </div>

                      <h3 className="quiz-question-title">{q.prompt}</h3>

                      <div
                        className="quiz-options-grid"
                        role="radiogroup"
                        aria-label={`Câu ${index + 1}`}
                      >
                        {q.options.map((opt, optIdx) => {
                          const isSelected = chosenOptionId === opt.option_id
                          const keyLabel = POSITION_KEYS[optIdx] ?? String(opt.position)

                          return (
                            <button
                              key={opt.option_id}
                              type="button"
                              role="radio"
                              disabled={isSubmittingAttempt}
                              aria-checked={isSelected}
                              className={`quiz-option-row ${isSelected ? 'is-selected' : ''}`}
                              onClick={() => handleSelectOption(q.question_id, opt.option_id)}
                            >
                              <span className="quiz-option-key">{keyLabel}</span>
                              <span className="quiz-option-text">{opt.text}</span>
                            </button>
                          )
                        })}
                      </div>
                    </li>
                  )
                })}
              </ol>

              <div className="quiz-submit-bar">
                <span>
                  Kết quả bài làm được chấm trực tiếp trên máy chủ và lưu vào lịch sử đào tạo của doanh nghiệp.
                </span>
                <button
                  className="primary-button quiz-submit-button"
                  type="submit"
                  disabled={isSubmittingAttempt}
                >
                  {isSubmittingAttempt
                    ? 'Đang chấm điểm...'
                    : 'Nộp bài & Chấm điểm ngay'}
                </button>
              </div>
            </form>
          )}
        </div>
      ) : (
        <div className="quiz-author-container">
          <ol className="author-stepper" aria-label="Quy trình biên soạn đề">
            <li className={draftQuizzes.length === 0 ? 'is-current' : 'is-done'}>
              <span className="stepper-index">1</span>
              <div>
                <strong>Khởi tạo đề nháp</strong>
                <span>Đặt tiêu đề đề kiểm tra</span>
              </div>
            </li>
            <li className={activeDraft && activeDraft.questions.length === 0 ? 'is-current' : activeDraft ? 'is-done' : ''}>
              <span className="stepper-index">2</span>
              <div>
                <strong>Biên soạn câu hỏi</strong>
                <span>Gắn đáp án &amp; văn bản nguồn</span>
              </div>
            </li>
            <li className={activeDraft && activeDraft.questions.length > 0 ? 'is-current' : ''}>
              <span className="stepper-index">3</span>
              <div>
                <strong>Xem trước &amp; Phát hành</strong>
                <span>Rà soát trước khi mở cho nhân viên</span>
              </div>
            </li>
          </ol>

          <section className="upload-panel">
            <div className="upload-heading">
              <div>
                <h2>Tạo đề kiểm tra cho {subjectName}</h2>
                <p>
                  Đề kiểm tra mới luôn bắt đầu ở trạng thái Nháp (DRAFT) để người phụ trách rà soát câu hỏi trước khi phát hành cho nhân viên.
                </p>
              </div>
            </div>

            <form className="subject-create-form" onSubmit={(e) => void handleCreateDraftQuiz(e)}>
              <label className="form-field" htmlFor="new-quiz-title">
                <span>Tiêu đề đề kiểm tra onboarding</span>
                <input
                  id="new-quiz-title"
                  type="text"
                  placeholder="VD: Kiểm tra nhận thức Bảo mật & Nghỉ phép năm 2026"
                  value={newQuizTitle}
                  onChange={(e) => setNewQuizTitle(e.target.value)}
                  disabled={authorBusy || !subjectId}
                />
              </label>
              <div className="quiz-table-actions">
                <button
                  className="primary-button"
                  type="submit"
                  disabled={authorBusy || !subjectId}
                >
                  {isCreatingQuiz ? 'Đang tạo...' : 'Tạo đề nháp mới'}
                </button>
              </div>
            </form>

            {authorFeedback && (
              <p className="form-message success-message" role="status">
                {authorFeedback}
              </p>
            )}
            {authorError && (
              <p className="form-message error-message" role="alert">
                {authorError}
              </p>
            )}
          </section>

          {draftQuizzes.length > 0 && (
            <section className="upload-panel">
              <div className="upload-heading">
                <div>
                  <h2>Thêm câu hỏi vào đề nháp đang chọn</h2>
                </div>

                <label className="compact-subject-field" htmlFor="draft-quiz-select">
                  <span>Đề nháp đang biên soạn</span>
                  <select
                    id="draft-quiz-select"
                    disabled={authorBusy}
                    value={selectedDraftQuizId}
                    onChange={(e) => setSelectedDraftQuizId(e.target.value)}
                  >
                    {draftQuizzes.map((d) => (
                      <option key={d.quiz_id} value={d.quiz_id}>
                        {d.title} ({d.questions.length} câu)
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <div className="quick-presets-row">
                <div className="preset-fill-pills">
                  <span className="preset-label">Điền câu mẫu vào form, kiểm tra và chọn văn bản nguồn:</span>
                  <button
                    type="button"
                    className="prompt-pill"
                    onClick={() => handleFillPresetIntoForm(0)}
                  >
                    Mẫu 1: Nghỉ phép &ge; 3 ngày
                  </button>
                  <button
                    type="button"
                    className="prompt-pill"
                    onClick={() => handleFillPresetIntoForm(1)}
                  >
                    Mẫu 2: Mật khẩu &amp; 2FA
                  </button>
                  <button
                    type="button"
                    className="prompt-pill"
                    onClick={() => handleFillPresetIntoForm(2)}
                  >
                    Mẫu 3: Chế độ Hybrid
                  </button>
                </div>
              </div>

              <form className="quiz-author-form" onSubmit={(e) => void handleAddQuestion(e)}>
                <label className="field" htmlFor="quiz-q-prompt">
                  <span>Nội dung câu hỏi tình huống / quy định</span>
                  <input
                    id="quiz-q-prompt"
                    type="text"
                    placeholder="VD: Theo quy định hiện hành, nhân viên cần báo trước bao lâu khi xin nghỉ phép từ 3 ngày trở lên?"
                    value={questionPrompt}
                    onChange={(e) => setQuestionPrompt(e.target.value)}
                  />
                </label>

                <div className="quiz-author-options-grid">
                  <label className="field" htmlFor="quiz-opt-a">
                    <span>Phương án A</span>
                    <input
                      id="quiz-opt-a"
                      type="text"
                      placeholder="Nhập phương án A..."
                      value={optionA}
                      onChange={(e) => setOptionA(e.target.value)}
                    />
                  </label>
                  <label className="field" htmlFor="quiz-opt-b">
                    <span>Phương án B</span>
                    <input
                      id="quiz-opt-b"
                      type="text"
                      placeholder="Nhập phương án B..."
                      value={optionB}
                      onChange={(e) => setOptionB(e.target.value)}
                    />
                  </label>
                  <label className="field" htmlFor="quiz-opt-c">
                    <span>Phương án C</span>
                    <input
                      id="quiz-opt-c"
                      type="text"
                      placeholder="Nhập phương án C..."
                      value={optionC}
                      onChange={(e) => setOptionC(e.target.value)}
                    />
                  </label>
                  <label className="field" htmlFor="quiz-opt-d">
                    <span>Phương án D</span>
                    <input
                      id="quiz-opt-d"
                      type="text"
                      placeholder="Nhập phương án D..."
                      value={optionD}
                      onChange={(e) => setOptionD(e.target.value)}
                    />
                  </label>
                </div>

                <div className="quiz-author-meta-row">
                  <label className="field" htmlFor="quiz-correct-idx">
                    <span>Đáp án đúng</span>
                    <select
                      id="quiz-correct-idx"
                      value={correctIndex}
                      onChange={(e) => setCorrectIndex(Number(e.target.value))}
                    >
                      <option value={0}>Phương án A</option>
                      <option value={1}>Phương án B</option>
                      <option value={2}>Phương án C</option>
                      <option value={3}>Phương án D</option>
                    </select>
                  </label>

                  <label className="field" htmlFor="quiz-source-doc">
                    <span>Văn bản chính sách nguồn (Bắt buộc)</span>
                    <select
                      id="quiz-source-doc"
                      required
                      value={sourceDocId}
                      onChange={(e) => setSourceDocId(e.target.value)}
                    >
                      <option value="">-- Chọn văn bản nguồn --</option>
                      {documents
                        .filter((doc) => !doc.status || doc.status === 'INDEXED')
                        .map((doc) => (
                          <option key={doc.document_id} value={doc.document_id}>
                            {doc.filename}
                          </option>
                        ))}
                    </select>
                  </label>

                </div>

                <div className="quiz-author-actions">
                  <button
                    className="secondary-button"
                    type="submit"
                    disabled={authorBusy}
                  >
                    {isAddingQuestion ? 'Đang lưu câu hỏi...' : '+ Thêm câu hỏi vào đề nháp'}
                  </button>
                  {activeDraft && activeDraft.questions.length > 0 && (
                    <button
                      className="primary-button"
                      type="button"
                      disabled={authorBusy || hasUnlinkedQuestions}
                      title={
                        hasUnlinkedQuestions
                          ? 'Cần gắn văn bản chính sách nguồn cho mọi câu hỏi trước khi phát hành'
                          : undefined
                      }
                      onClick={() => void handlePublishDraft(activeDraft.quiz_id)}
                    >
                      {isPublishingQuiz
                        ? 'Đang phát hành...'
                        : `Phát hành đề "${activeDraft.title}" (${activeDraft.questions.length} câu)`}
                    </button>
                  )}
                </div>
              </form>
            </section>
          )}

          {activeDraft && activeDraft.questions.length > 0 && (
            <section className="document-panel">
              <div className="panel-heading">
                <div>
                  <h2>Xem trước: {activeDraft.title} ({activeDraft.questions.length} câu)</h2>
                  <p>
                    {hasUnlinkedQuestions
                      ? `Có ${unlinkedQuestionCount} câu hỏi chưa gắn văn bản chính sách nguồn — không thể phát hành cho đến khi bổ sung nguồn.`
                      : 'Kiểm tra lại nội dung câu hỏi, đáp án và văn bản nguồn trước khi phát hành chính thức.'}
                  </p>
                </div>
                <button
                  className="primary-button"
                  type="button"
                  disabled={authorBusy || hasUnlinkedQuestions}
                  title={
                    hasUnlinkedQuestions
                      ? 'Cần gắn văn bản chính sách nguồn cho mọi câu hỏi trước khi phát hành'
                      : undefined
                  }
                  onClick={() => void handlePublishDraft(activeDraft.quiz_id)}
                >
                  {isPublishingQuiz ? 'Đang phát hành...' : 'Phát hành đề này'}
                </button>
              </div>
              <ol className="draft-preview-list">
                {activeDraft.questions.map((q, idx) => (
                  <li key={q.question_id} className="draft-preview-item">
                    <div className="draft-preview-head">
                      <span className="quiz-question-number">Câu {idx + 1}</span>
                      {q.source_document_id ? (
                        <span className="version-pill" title={q.source_document_id}>
                          Bản {q.source_document_id.slice(0, 8)}
                        </span>
                      ) : (
                        <span className="status status-failed" role="note">
                          Chưa gắn văn bản nguồn
                        </span>
                      )}
                    </div>
                    <p className="draft-preview-prompt">{q.prompt}</p>
                    <ul className="draft-preview-options">
                      {q.options.map((opt, optIdx) => (
                        <li key={opt.option_id}>
                          <span>{POSITION_KEYS[optIdx] ?? optIdx + 1}.</span> {opt.text}
                        </li>
                      ))}
                    </ul>
                  </li>
                ))}
              </ol>
            </section>
          )}

          <section className="document-panel">
            <div className="panel-heading">
              <div>
                <span className="panel-kicker">Danh sách đề kiểm tra trên hệ thống</span>
                <h2>Đề đã phát hành ({publishedQuizzes.length}) & Đề nháp ({draftQuizzes.length})</h2>
              </div>
            </div>

            {publishedQuizzes.length === 0 && draftQuizzes.length === 0 ? (
              <p className="state-message">Chưa có đề kiểm tra nào trong chuyên mục này.</p>
            ) : (
              <div className="table-wrapper">
                <table className="responsive-card-table">
                  <thead>
                    <tr>
                      <th>Tiêu đề đề kiểm tra</th>
                      <th>Số câu hỏi</th>
                      <th>Trạng thái</th>
                      <th>Mã định danh (Quiz ID)</th>
                      <th>Thao tác</th>
                    </tr>
                  </thead>
                  <tbody>
                    {draftQuizzes.map((draft) => (
                      <tr key={draft.quiz_id}>
                        <td data-label="Tiêu đề đề kiểm tra">
                          <strong>{draft.title}</strong>
                          <span className="document-type">Bản nháp đang biên soạn</span>
                        </td>
                        <td data-label="Số câu hỏi">{draft.questions.length} câu</td>
                        <td data-label="Trạng thái">
                          <span className="status status-processing">Chờ duyệt (DRAFT)</span>
                        </td>
                        <td data-label="Mã định danh">
                          <code>{draft.quiz_id.slice(0, 12)}...</code>
                        </td>
                        <td data-label="Thao tác" className="actions quiz-table-actions">
                          <button
                            type="button"
                            className="primary-button"
                            disabled={draft.questions.length === 0 || authorBusy || draft.questions.some((q) => !q.source_document_id)}
                            onClick={() => void handlePublishDraft(draft.quiz_id)}
                          >
                            Phát hành ngay
                          </button>
                        </td>
                      </tr>
                    ))}
                    {publishedQuizzes.map((pub) => (
                      <tr key={pub.quiz_id}>
                        <td data-label="Tiêu đề đề kiểm tra">
                          <strong>{pub.title}</strong>
                          <span className="document-type">Đề chính thức cho nhân viên</span>
                        </td>
                        <td data-label="Số câu hỏi">{pub.question_count} câu</td>
                        <td data-label="Trạng thái">
                          <span className="status status-indexed">Đã phát hành (PUBLISHED)</span>
                        </td>
                        <td data-label="Mã định danh">
                          <code>{pub.quiz_id.slice(0, 12)}...</code>
                        </td>
                        <td data-label="Thao tác" className="actions quiz-table-actions">
                          <span className="version-pill">Sẵn sàng phục vụ nhân viên</span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  )
}

export default OnboardingQuizPanel

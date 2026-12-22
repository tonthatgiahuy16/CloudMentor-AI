import { formatScore, hasPassed } from '../services/score'
import { useEffect, useMemo, useState } from 'react'

import { getMyAttemptResults } from '../services/api'
import type { EmployeeAttemptHistoryItem } from '../types/quiz'

interface MyResultsPanelProps {
  onGoToQuiz: () => void
}

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return 'Chưa rõ thời gian'
  return new Intl.DateTimeFormat('vi-VN', {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(iso))
}

function MyResultsPanel({ onGoToQuiz }: MyResultsPanelProps) {
  const [attempts, setAttempts] = useState<EmployeeAttemptHistoryItem[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [selectedAttemptId, setSelectedAttemptId] = useState<string | null>(
    null,
  )
  const [searchEmployee, setSearchEmployee] = useState('')

  useEffect(() => {
    let isMounted = true

    async function loadMyAttempts() {
      setIsLoading(true)
      setLoadError(null)
      try {
        const result = await getMyAttemptResults()
        if (isMounted) {
          setAttempts(result)
        }
      } catch (requestError) {
        if (isMounted) {
          setLoadError(
            requestError instanceof Error
              ? requestError.message
              : 'Không thể tải lịch sử bài kiểm tra từ máy chủ',
          )
        }
      } finally {
        if (isMounted) {
          setIsLoading(false)
        }
      }
    }

    void loadMyAttempts()

    return () => {
      isMounted = false
    }
  }, [])

  const filtered = useMemo(() => {
    const q = searchEmployee.trim().toLowerCase()
    if (!q) return attempts
    return attempts.filter(
      (a) =>
        a.employee_id.toLowerCase().includes(q)
        || a.quiz_title.toLowerCase().includes(q),
    )
  }, [attempts, searchEmployee])

  const passedCount = filtered.filter((a) => hasPassed(a.score)).length

  const selectedAttempt = useMemo(() => {
    if (!selectedAttemptId) return filtered[0] ?? null
    return filtered.find((a) => a.attempt_id === selectedAttemptId)
      ?? filtered[0]
      ?? null
  }, [filtered, selectedAttemptId])

  return (
    <div className="my-results-workspace">
      <section className="summary-grid" aria-label="Tổng kết bài kiểm tra cá nhân">
        <article className="summary-card">
          <div className="summary-card-head">
            <span>Lượt làm bài đã ghi nhận</span>
            <span className="summary-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24"><path d="M9 11l3 3L22 4" /><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" /></svg>
            </span>
          </div>
          <strong>{filtered.length}</strong>
          <small>Đã hoàn thành và chấm điểm</small>
        </article>
        <article className="summary-card success-card">
          <div className="summary-card-head">
            <span>Đạt mốc tham chiếu (&ge;80%)</span>
            <span className="summary-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24"><path d="M20 6 9 17l-5-5" /></svg>
            </span>
          </div>
          <strong>{passedCount}</strong>
          <small>Mốc tham chiếu demo (không phải kết luận tuân thủ/HR)</small>
        </article>
        <article className="summary-card processing-card">
          <div className="summary-card-head">
            <span>Dưới mốc tham chiếu (&lt;80%)</span>
            <span className="summary-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" /><path d="M12 8v4M12 16h.01" /></svg>
            </span>
          </div>
          <strong>{filtered.length - passedCount}</strong>
          <small>Gợi ý xem lại điều khoản dẫn chiếu</small>
        </article>
      </section>

      <section className="document-panel" aria-label="Lịch sử bài kiểm tra của nhân viên">
        <div className="panel-heading overview-heading">
          <div>
            <span className="panel-kicker">Hồ sơ hòa nhập & đánh giá cá nhân</span>
            <h2>Kết quả kiểm tra chính sách của bạn</h2>
            <p>
              Đối chiếu điểm số, xem lại các câu trả lời chưa đúng và các điều khoản văn bản chính sách cần đọc lại.
            </p>
          </div>

          <div className="overview-filters">
            <input
              type="search"
              placeholder="Lọc theo tên hoặc mã nhân viên..."
              value={searchEmployee}
              onChange={(e) => setSearchEmployee(e.target.value)}
            />
          </div>
        </div>

        {isLoading ? (
          <div className="state-message">
            <strong>Đang tải lịch sử bài kiểm tra...</strong>
            <span>Đang đồng bộ kết quả từ PostgreSQL.</span>
          </div>
        ) : loadError ? (
          <div className="state-message error-state">
            <strong>Không thể tải kết quả kiểm tra</strong>
            <span>{loadError}</span>
          </div>
        ) : filtered.length === 0 ? (
          <div className="state-message">
            <strong>Chưa có bài kiểm tra nào được hoàn thành</strong>
            <span>
              Hãy chuyển sang mục &ldquo;Làm bài kiểm tra&rdquo; để thực hiện bài đánh giá nhận thức chính sách.
            </span>
            <div style={{ marginTop: '14px' }}>
              <button
                className="primary-button"
                type="button"
                onClick={onGoToQuiz}
              >
                Làm bài kiểm tra ngay
              </button>
            </div>
          </div>
        ) : (
          <div className="my-results-layout">
            <div className="table-wrapper my-results-table-col">
              <table className="responsive-card-table">
                <thead>
                  <tr>
                    <th>Đề kiểm tra</th>
                    <th>Nhân viên</th>
                    <th>Điểm số</th>
                    <th>Kết quả</th>
                    <th>Thời gian nộp</th>
                    <th>Thao tác</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((attempt) => {
                    const pct = formatScore(attempt.score)
                    const isPassed = hasPassed(attempt.score)
                    const isSelected =
                      selectedAttempt?.attempt_id === attempt.attempt_id

                    return (
                      <tr
                        key={attempt.attempt_id}
                        className={isSelected ? 'is-active-row' : ''}
                      >
                        <td data-label="Đề kiểm tra">
                          <strong>{attempt.quiz_title}</strong>
                          <span className="document-type">{attempt.subject_name}</span>
                        </td>
                        <td data-label="Nhân viên">{attempt.employee_id}</td>
                        <td data-label="Điểm số">
                          <strong>{pct}</strong>
                          <span className="document-type">
                            {attempt.correct_count} / {attempt.total_questions} câu
                          </span>
                        </td>
                        <td data-label="Kết quả">
                          <span
                            className={`status ${
                              isPassed ? 'status-indexed' : 'status-failed'
                            }`}
                          >
                            {isPassed ? 'Đạt mốc (≥80%)' : 'Dưới mốc (<80%)'}
                          </span>
                        </td>
                        <td data-label="Thời gian nộp">{formatDateTime(attempt.graded_at)}</td>
                        <td data-label="Thao tác" className="actions quiz-table-actions">
                          <button
                            type="button"
                            className={isSelected ? 'primary-button' : 'secondary-button'}
                            onClick={() => setSelectedAttemptId(attempt.attempt_id)}
                          >
                            {isSelected ? 'Đang xem' : 'Xem chi tiết'}
                          </button>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>

            {selectedAttempt && (() => {
              const scoreLabel = formatScore(selectedAttempt.score)
              const progress = Math.min(1, Math.max(0, selectedAttempt.score))
              const selectedPassed = hasPassed(selectedAttempt.score)
              const radius = 26
              const circumference = 2 * Math.PI * radius
              const strokeDashoffset =
                circumference * (1 - progress)

              return (
                <div className="my-results-detail-card">
                  <div className="panel-heading my-results-detail-head">
                    <div>
                      <span className="panel-kicker">Chi tiết bài làm</span>
                      <h3>{selectedAttempt.quiz_title}</h3>
                      <p>
                        Mã bài: <code>{selectedAttempt.attempt_id.slice(0, 8)}</code> · Người làm:{' '}
                        <strong>{selectedAttempt.employee_id}</strong>
                      </p>
                    </div>
                    <div
                      className={`score-ring-box ${selectedPassed ? 'is-passed' : 'is-failed'}`}
                      aria-label={`Điểm ${scoreLabel}`}
                    >
                      <svg viewBox="0 0 64 64" className="score-ring-svg" aria-hidden="true">
                        <circle className="score-ring-bg" cx="32" cy="32" r={radius} />
                        <circle
                          className="score-ring-fg"
                          cx="32"
                          cy="32"
                          r={radius}
                          strokeDasharray={circumference}
                          strokeDashoffset={strokeDashoffset}
                        />
                      </svg>
                      <span className="score-ring-label">{scoreLabel}</span>
                    </div>
                  </div>

                  <ol className="quiz-graded-items">
                    {selectedAttempt.answers.map((answer, index) => (
                      <li
                        key={answer.question_id}
                        className={`quiz-graded-card ${
                          answer.is_correct ? 'is-correct' : 'is-wrong'
                        }`}
                      >
                        <div className="quiz-graded-header">
                          <span className="quiz-question-number">Câu {index + 1}</span>
                          <span
                            className={`status ${
                              answer.is_correct ? 'status-indexed' : 'status-failed'
                            }`}
                          >
                            {answer.is_correct ? 'Chính xác' : 'Cần đọc lại quy định'}
                          </span>
                        </div>
                        {answer.question_prompt && (
                          <p className="quiz-graded-prompt">{answer.question_prompt}</p>
                        )}
                        <div className="quiz-graded-meta">
                          <span>
                            Bạn đã chọn:{' '}
                            <strong>
                              {answer.selected_option_text ?? (
                                answer.selected_option_id
                                  ? `Phương án ${answer.selected_option_id.slice(0, 8)}`
                                  : 'Chưa chọn'
                              )}
                            </strong>
                          </span>
                          {!answer.is_correct && answer.correct_option_text && (
                            <span>
                              Đáp án đúng:{' '}
                              <strong>{answer.correct_option_text}</strong>
                            </span>
                          )}
                          {(answer.source_document_filename || answer.source_document_id || answer.source_document_version) && (
                            <span>
                              Nguồn tài liệu:{' '}
                              <strong>
                                {answer.source_document_filename
                                  ?? (answer.source_document_id
                                    ? `Doc ${answer.source_document_id.slice(0, 8)}`
                                    : 'Chưa gắn nguồn')}
                                {answer.source_document_id
                                  ? ` (bản ${answer.source_document_id.slice(0, 8)})`
                                  : ''}
                              </strong>
                            </span>
                          )}
                        </div>
                      </li>
                    ))}
                  </ol>
                </div>
              )
            })()}
          </div>
        )}
      </section>
    </div>
  )
}

export default MyResultsPanel

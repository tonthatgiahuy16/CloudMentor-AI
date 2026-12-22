import { formatScore, hasPassed } from '../services/score'
import { useEffect, useMemo, useState } from 'react'

import {
  getPublishedQuizzes,
  getQuizAttemptResults,
  getQuizOverview,
} from '../services/api'
import type {
  AttemptResult,
  QuizOverview,
  QuizSummary,
} from '../types/quiz'
import type { SubjectRecord } from '../types/subject'

interface TrainingOverviewPanelProps {
  subjects: SubjectRecord[]
  selectedSubjectId: string
  refreshKey: number
}

interface QuizOverviewRow {
  quiz: QuizSummary
  subjectName: string
  overview: QuizOverview
}

interface AttemptHistoryRow extends AttemptResult {
  subject_id: string
  quiz_title: string
  subject_name: string
  completed_at: string
}

function formatDateTime(iso: string): string {
  return new Intl.DateTimeFormat('vi-VN', {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(iso))
}

function TrainingOverviewPanel({
  subjects,
  selectedSubjectId,
  refreshKey,
}: TrainingOverviewPanelProps) {
  const [filterMode, setFilterMode] = useState<'all' | 'current'>('all')
  const [retry, setRetry] = useState(0)
  const subjectId = filterMode === 'current' ? selectedSubjectId : null
  const targetSubjects = useMemo(() => subjectId === null
    ? subjects
    : subjects.filter(subject => subject.subject_id === subjectId), [subjects, subjectId])

  return (
    <div className="overview-workspace">
      <div className="overview-filters">
        <select
          aria-label="Phạm vi chuyên mục"
          value={filterMode}
          onChange={(e) => setFilterMode(e.target.value as 'all' | 'current')}
        >
          <option value="all">Tất cả chuyên mục ({subjects.length})</option>
          <option value="current" disabled={!selectedSubjectId}>Chỉ chuyên mục đang chọn</option>
        </select>
      </div>
      <Report
        key={JSON.stringify([subjectId, targetSubjects, refreshKey, retry])}
        targetSubjects={targetSubjects}
        onRetry={() => setRetry(value => value + 1)}
      />
    </div>
  )
}

function Report({ targetSubjects, onRetry }: {
  targetSubjects: SubjectRecord[]
  onRetry: () => void
}) {
  const [searchEmployee, setSearchEmployee] = useState('')
  const [quizRows, setQuizRows] = useState<QuizOverviewRow[]>([])
  const [serverAttempts, setServerAttempts] = useState<AttemptHistoryRow[]>([])
  const [isLoadingOverview, setIsLoadingOverview] = useState(true)
  const [overviewError, setOverviewError] = useState<string | null>(null)

  useEffect(() => {
    let isMounted = true

    async function loadServerOverview() {
      setIsLoadingOverview(true)
      setOverviewError(null)

      try {
        const rows: QuizOverviewRow[] = []
        const attempts: AttemptHistoryRow[] = []

        for (const subject of targetSubjects) {
          if (!isMounted) return
          const quizzes = await getPublishedQuizzes(subject.subject_id)
          if (!isMounted) return
          const details = await Promise.all(
            quizzes.map(async (quiz) => {
              const [overview, quizAttempts] = await Promise.all([
                getQuizOverview(quiz.quiz_id),
                getQuizAttemptResults(quiz.quiz_id),
              ])
              return {
                row: {
                  quiz,
                  subjectName: subject.name,
                  overview,
                } satisfies QuizOverviewRow,
                attempts: quizAttempts.map(
                  (attempt): AttemptHistoryRow => ({
                    ...attempt,
                    subject_id: subject.subject_id,
                    quiz_title: quiz.title,
                    subject_name: subject.name,
                    completed_at:
                      attempt.graded_at ?? new Date(0).toISOString(),
                  }),
                ),
              }
            }),
          )

          for (const detail of details) {
            rows.push(detail.row)
            attempts.push(...detail.attempts)
          }
        }

        if (isMounted) {
          setQuizRows(rows)
          setServerAttempts(attempts)
        }
      } catch (requestError) {
        if (isMounted) {
          setOverviewError(
            requestError instanceof Error
              ? requestError.message
              : 'Không thể tải báo cáo tổng quan từ máy chủ',
          )
        }
      } finally {
        if (isMounted) {
          setIsLoadingOverview(false)
        }
      }
    }

    void loadServerOverview()

    return () => {
      isMounted = false
    }
  }, [targetSubjects])

  const mergedAttempts = useMemo(() => {
    return [...serverAttempts].sort(
      (left, right) =>
        new Date(right.completed_at).getTime()
        - new Date(left.completed_at).getTime(),
    )
  }, [serverAttempts])

  const filteredAttempts = useMemo(() => {
    return mergedAttempts.filter((attempt) => {
      const matchesSearch =
        !searchEmployee.trim()
        || attempt.employee_id
          .toLowerCase()
          .includes(searchEmployee.trim().toLowerCase())
        || attempt.quiz_title
          .toLowerCase()
          .includes(searchEmployee.trim().toLowerCase())
      return matchesSearch
    })
  }, [mergedAttempts, searchEmployee])

  const aggregateStats = useMemo(() => {
    const totalServerAttempts = quizRows.reduce(
      (sum, item) => sum + item.overview.attempt_count,
      0,
    )
    const totalGraded = quizRows.reduce(
      (sum, item) => sum + item.overview.graded_attempt_count,
      0,
    )

    const weightedScoreSum = quizRows.reduce(
      (sum, item) =>
        sum
        + (item.overview.average_score ?? 0)
          * item.overview.graded_attempt_count,
      0,
    )

    const avgScore =
      totalGraded > 0 ? formatScore(weightedScoreSum / totalGraded) : '—'

    return {
      publishedQuizCount: quizRows.length,
      totalServerAttempts,
      totalGraded,
      avgScore,
    }
  }, [quizRows])

  const scoreAnalytics = useMemo(() => {
    const total = serverAttempts.length
    const passed = serverAttempts.filter((a) => hasPassed(a.score)).length
    const failed = total - passed
    const passRate = total > 0 ? Math.round((passed / total) * 100) : 0

    const buckets = [
      { label: '80% – 100% (Đạt)', count: 0, tone: 'success' as const },
      { label: '70% đến dưới 80%', count: 0, tone: 'warning' as const },
      { label: '50% đến dưới 70%', count: 0, tone: 'warning' as const },
      { label: 'Dưới 50%', count: 0, tone: 'danger' as const },
    ]

    for (const attempt of serverAttempts) {
      if (hasPassed(attempt.score)) buckets[0].count += 1
      else if (attempt.score >= 0.7) buckets[1].count += 1
      else if (attempt.score >= 0.5) buckets[2].count += 1
      else buckets[3].count += 1
    }

    return { total, passed, failed, passRate, buckets }
  }, [serverAttempts])

  if (isLoadingOverview) {
    return <div className="state-message" role="status">Đang tải thống kê từ máy chủ...</div>
  }
  if (overviewError !== null) {
    return (
      <div className="error-banner" role="alert">
        <span>{overviewError}</span>
        <button type="button" onClick={onRetry}>Thử lại</button>
      </div>
    )
  }

  return (
    <>
      <section className="document-panel" aria-label="Thống kê theo đề kiểm tra từ máy chủ">
        <div className="panel-heading overview-heading">
          <div>
            <h2>Báo cáo theo đề kiểm tra</h2>
            <p>
              Tổng hợp số lượt tham gia và điểm trung bình cho từng đề đã phát hành.
            </p>
          </div>
        </div>

        {quizRows.length === 0 ? (
          <div className="state-message">
            <strong>Chưa có đề kiểm tra nào được phát hành</strong>
            <span>Hãy phát hành ít nhất một đề kiểm tra ở mục Biên soạn đề để xem thống kê.</span>
          </div>
        ) : (
          <div className="table-wrapper">
            <table className="responsive-card-table">
              <thead>
                <tr>
                  <th>Đề kiểm tra chính sách</th>
                  <th>Chuyên mục</th>
                  <th>Số câu hỏi</th>
                  <th>Lượt bắt đầu</th>
                  <th>Lượt đã chấm (GRADED)</th>
                  <th>Điểm trung bình</th>
                </tr>
              </thead>
              <tbody>
                {quizRows.map(({ quiz, subjectName, overview }) => (
                  <tr key={quiz.quiz_id}>
                    <td data-label="Đề kiểm tra">
                      <strong>{quiz.title}</strong>
                      <span className="document-type">ID: {quiz.quiz_id.slice(0, 8)}</span>
                    </td>
                    <td data-label="Chuyên mục">{subjectName}</td>
                    <td data-label="Số câu hỏi">{quiz.question_count} câu</td>
                    <td data-label="Lượt bắt đầu">{overview.attempt_count} lượt</td>
                    <td data-label="Lượt đã chấm">
                      <span className="version-pill">
                        {overview.graded_attempt_count} lượt hoàn thành
                      </span>
                    </td>
                    <td data-label="Điểm trung bình">
                      {overview.average_score !== null ? (() => {
                        const rowPercent = formatScore(overview.average_score)
                        return (
                          <span
                            className={`status ${
                              hasPassed(overview.average_score)
                                ? 'status-indexed'
                                : 'status-processing'
                            }`}
                          >
                            {rowPercent}
                          </span>
                        )
                      })() : (
                        <span className="status status-deleted">Chưa có bài nộp</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="document-panel" aria-label="Bảng kết quả chi tiết của nhân viên">
        <div className="panel-heading overview-heading">
          <div>
            <h2>Chi tiết lượt hoàn thành</h2>
            <p>
              Tìm kiếm chỉ lọc bảng chi tiết. Các chỉ số và biểu đồ vẫn theo phạm vi chuyên mục.
            </p>
          </div>

          <div className="overview-filters">
            <input
              type="search"
              aria-label="Tìm trong bảng chi tiết"
              placeholder="Tìm mã nhân viên, tên đề..."
              value={searchEmployee}
              onChange={(e) => setSearchEmployee(e.target.value)}
            />
          </div>
        </div>

        {filteredAttempts.length === 0 ? (
          <div className="state-message">
            <strong>Chưa có bài nộp chi tiết trong bộ lọc này</strong>
            <span>Khi nhân viên mới hoàn thành bài kiểm tra, kết quả chi tiết sẽ hiển thị tại đây.</span>
          </div>
        ) : (
          <div className="table-wrapper">
            <table className="responsive-card-table">
              <thead>
                <tr>
                  <th>Nhân viên mới</th>
                  <th>Đề kiểm tra</th>
                  <th>Chuyên mục</th>
                  <th>Số câu đúng</th>
                  <th>Điểm số</th>
                  <th>Đánh giá</th>
                  <th>Thời gian nộp</th>
                </tr>
              </thead>
              <tbody>
                {filteredAttempts.map((attempt) => {
                  const percentScore = formatScore(attempt.score)
                  const passed = hasPassed(attempt.score)
                  return (
                    <tr key={attempt.attempt_id}>
                      <td data-label="Nhân viên mới">
                        <strong>{attempt.employee_id}</strong>
                        <span className="document-type">
                          Mã bài làm: {attempt.attempt_id.slice(0, 8)}
                        </span>
                      </td>
                      <td data-label="Đề kiểm tra">{attempt.quiz_title}</td>
                      <td data-label="Chuyên mục">{attempt.subject_name}</td>
                      <td data-label="Số câu đúng">
                        <span className="version-pill">
                          {attempt.correct_count} / {attempt.total_questions} câu
                        </span>
                      </td>
                      <td data-label="Điểm số">
                        <strong>{percentScore}</strong>
                      </td>
                      <td data-label="Đánh giá">
                        <span
                          className={`status ${
                            passed ? 'status-indexed' : 'status-failed'
                          }`}
                        >
                          {passed ? 'Đạt mốc (≥80%)' : 'Dưới mốc (<80%)'}
                        </span>
                      </td>
                      <td data-label="Thời gian nộp">{formatDateTime(attempt.completed_at)}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {scoreAnalytics.total > 0 && scoreAnalytics.total < 5 && (
        <p className="overview-small-sample" role="status">
          Trong bộ lọc có {scoreAnalytics.total} bài đã chấm: {scoreAnalytics.passed} đạt mốc tham chiếu (≥80%), {scoreAnalytics.failed} dưới mốc.
          Mẫu còn ít, chỉ nên xem từng bài trong bảng chi tiết; chưa dùng để kết luận tuân thủ hay nhân sự.
        </p>
      )}

      {scoreAnalytics.total >= 5 && (
        <section className="summary-grid" aria-label="Chỉ số tổng quan đào tạo">
          <article className="summary-card">
            <div className="summary-card-head">
              <span>Lượt bài đã chấm</span>
              <span className="summary-icon" aria-hidden="true">
                <svg viewBox="0 0 24 24"><path d="M9 11l3 3L22 4" /><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" /></svg>
              </span>
            </div>
            <strong>{aggregateStats.totalGraded}</strong>
            <small>
              Trên {aggregateStats.publishedQuizCount} đề phát hành · {aggregateStats.totalServerAttempts} lượt bắt đầu
            </small>
          </article>
          <article className="summary-card success-card">
            <div className="summary-card-head">
              <span>Điểm trung bình</span>
              <span className="summary-icon" aria-hidden="true">
                <svg viewBox="0 0 24 24"><path d="M12 20V10M18 20V4M6 20v-4" /></svg>
              </span>
            </div>
            <strong>{aggregateStats.avgScore}</strong>
            <small>Trung bình các lượt đã chấm điểm</small>
          </article>
          <article className="summary-card processing-card">
            <div className="summary-card-head">
              <span>Tỷ lệ đạt mốc tham chiếu (≥80%)</span>
              <span className="summary-icon" aria-hidden="true">
                <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" /><path d="m9 12 2 2 4-4" /></svg>
              </span>
            </div>
            <strong>{scoreAnalytics.passRate}%</strong>
            <small>{scoreAnalytics.passed} đạt / {scoreAnalytics.total} bài trong bộ lọc</small>
          </article>
        </section>
      )}

      {scoreAnalytics.total >= 5 && <section className="analytics-grid" aria-label="Phân tích phân bố điểm số">
        <article className="document-panel analytics-card">
          <div className="panel-heading">
            <div>
              <h2>Tỷ lệ theo mốc tham chiếu (Demo)</h2>
              <p>
                {scoreAnalytics.total > 0 && scoreAnalytics.total < 5
                  ? `Mẫu còn ít (${scoreAnalytics.total} lượt) — chỉ mang tính tham khảo ban đầu, không dùng làm kết luận tuân thủ/nhân sự.`
                  : 'Phân tách số lượt đạt mốc tham chiếu (≥80%) và dưới mốc. Không dùng làm kết luận tuân thủ/nhân sự.'}
              </p>
            </div>
          </div>
          <div className="analytics-body">
            {scoreAnalytics.total === 0 ? (
              <p className="text-muted">Chưa có bài nộp để thống kê tỷ lệ đạt.</p>
            ) : (
              <>
                <div className="pass-rate-bar" role="img" aria-label={`Đạt ${scoreAnalytics.passRate}%`}>
                  <div
                    className="pass-rate-fill"
                    style={{ width: `${scoreAnalytics.passRate}%` }}
                  />
                </div>
                <div className="pass-rate-legend">
                  <span>
                    <i className="legend-dot is-success" />
                    Đạt mốc (≥80%): <strong>{scoreAnalytics.passed}</strong> ({scoreAnalytics.passRate}%)
                  </span>
                  <span>
                    <i className="legend-dot is-danger" />
                    Cần ôn lại: <strong>{scoreAnalytics.failed}</strong> ({100 - scoreAnalytics.passRate}%)
                  </span>
                </div>
              </>
            )}
          </div>
        </article>

        <article className="document-panel analytics-card">
          <div className="panel-heading">
            <div>
              <h2>Phân bố điểm số</h2>
              <p>
                {scoreAnalytics.total > 0 && scoreAnalytics.total < 5
                  ? `Tổng ${scoreAnalytics.total} bài nộp theo từng ngưỡng điểm thực tế.`
                  : 'Số lượng bài làm theo từng ngưỡng điểm thực tế.'}
              </p>
            </div>
          </div>
          <div className="analytics-body">
            {scoreAnalytics.total === 0 ? (
              <p className="text-muted">Chưa có bài nộp để phân bố dải điểm.</p>
            ) : (
              <div className="distribution-list">
                {scoreAnalytics.buckets.map((bucket) => {
                  const pct = Math.round((bucket.count / scoreAnalytics.total) * 100)
                  return (
                    <div className="distribution-row" key={bucket.label}>
                      <div className="distribution-label">
                        <span>{bucket.label}</span>
                        <strong>{bucket.count} ({pct}%)</strong>
                      </div>
                      <div className="distribution-track">
                        <div
                          className={`distribution-fill is-${bucket.tone}`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        </article>
      </section>}
    </>
  )
}

export default TrainingOverviewPanel

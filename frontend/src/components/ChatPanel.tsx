import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'

import { askQuestion, getChatScope } from '../services/api'
import type {
  ChatResponse,
  ChatScope,
  ChatSource,
} from '../types/chat'

import ReactMarkdown from 'react-markdown'

interface ChatPanelProps {
  subjectId: string
  subjectName: string
}

const SAMPLE_POLICY_QUESTIONS = [
  'Quy định về thời gian làm việc và nghỉ phép năm của nhân viên mới?',
  'Nhân viên mới cần tuân thủ những nguyên tắc bảo mật cơ bản nào?',
  'Quy trình liên hệ và xin hỗ trợ kỹ thuật / nhân sự khi gặp sự cố?',
] as const

function ChatPanel({
  subjectId,
  subjectName,
}: ChatPanelProps) {
  const [question, setQuestion] = useState('')
  const [result, setResult] = useState<ChatResponse | null>(null)
  const [isAsking, setIsAsking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const [expandedChunks, setExpandedChunks] = useState<Record<string, boolean>>({})

  const [scope, setScope] = useState<ChatScope | null>(null)
  const [scopeFailed, setScopeFailed] = useState(false)

  useEffect(() => {
    if (!subjectId) return
    let active = true
    getChatScope(subjectId).then(
      (data) => { if (active) setScope(data) },
      () => { if (active) setScopeFailed(true) },
    )
    return () => { active = false }
  }, [subjectId])

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()

    const text = question.trim()
    if (!text || !subjectId || isAsking) return

    setIsAsking(true)
    setError(null)
    setResult(null)
    setExpandedChunks({})

    try {
      setResult(await askQuestion(text, subjectId))
    } catch (requestError) {
      setError(
        requestError instanceof Error
          ? requestError.message
          : 'Không thể nhận câu trả lời từ kho chính sách',
      )
    } finally {
      setIsAsking(false)
    }
  }

  function handleCopyId(id: string) {
    void navigator.clipboard?.writeText(id)
    setCopiedId(id)
    window.setTimeout(() => setCopiedId(null), 1600)
  }

  return (
    <section className="chat-workspace" aria-label="Tra cứu chính sách có dẫn nguồn">
      <div className="chat-main-column">
        <div className="chat-scope-banner">
          <div className="chat-scope-copy">
            <span>Phạm vi tra cứu</span>
            <strong>{subjectName || 'Chưa chọn chuyên mục'}</strong>
            <p>
              {!subjectId ? 'Hãy chọn chuyên mục để tra cứu.'
                : scopeFailed ? 'Không thể tải số lượng văn bản.'
                  : scope
                    ? `${scope.applicable_count} văn bản đang áp dụng trên tổng số ${scope.total_count} văn bản trong chuyên mục.`
                    : 'Đang tải số lượng văn bản…'}
            </p>
          </div>
          <span className="scope-guard-badge">Chỉ dùng văn bản hiệu lực</span>
        </div>

        <div className="chat-panel">
          <div className="quick-prompts" aria-label="Gợi ý câu hỏi onboarding">
            <span className="quick-prompts-label">Gợi ý tra cứu nhanh:</span>
            <div className="quick-prompts-list">
              {SAMPLE_POLICY_QUESTIONS.map((sample) => (
                <button
                  key={sample}
                  type="button"
                  className="prompt-pill"
                  onClick={() => setQuestion(sample)}
                >
                  {sample}
                </button>
              ))}
            </div>
          </div>

          <form onSubmit={handleSubmit}>
            <label htmlFor="chat-question">Câu hỏi của nhân viên mới</label>
            <textarea
              id="chat-question"
              value={question}
              onChange={(event) => setQuestion(event.target.value)}
              maxLength={2000}
              rows={4}
              placeholder="Đặt câu hỏi bằng ngôn ngữ tự nhiên về nội quy, nghỉ phép, bảo mật hoặc quy trình hỗ trợ..."
            />
            <div className="chat-submit-row">
              <span>
                Chỉ trả lời dựa trên văn bản chính sách đang có hiệu lực và đính kèm vị trí nguồn.
              </span>
              <button
                type="submit"
                className="primary-button"
                disabled={
                  isAsking
                  || !question.trim()
                  || !subjectId
                }
              >
                {isAsking ? 'Đang đối chiếu chính sách...' : 'Tra cứu chính sách'}
              </button>
            </div>
          </form>

          {isAsking && (
            <p className="chat-status" role="status">
              Đang xác định văn bản áp dụng và trích xuất dẫn chứng trong {subjectName}...
            </p>
          )}
          {error && <p className="chat-error" role="alert">{error}</p>}

          {result ? (
            <div className="chat-result">
              <div className="chat-result-header">
                <div>
                  <span className="panel-kicker">Phản hồi từ chính sách hiện hành</span>
                  <h2>Nội dung giải đáp</h2>
                </div>
                <span className="citation-summary-badge">
                  {result.sources.length} đoạn trích dẫn
                </span>
              </div>
              <div className="chat-answer">
                <ReactMarkdown>{result.answer}</ReactMarkdown>
              </div>
            </div>
          ) : (
            <div className="chat-empty-answer">
              <strong>Sẵn sàng giải đáp chính sách Onboarding</strong>
              <span>
                Mọi câu trả lời đều kèm tên tài liệu và vị trí trang / đoạn văn để nhân viên tự kiểm chứng.
              </span>
            </div>
          )}
        </div>
      </div>

      <aside className="evidence-panel" aria-label="Nguồn đối chiếu chính sách">
        <div className="evidence-heading">
          <div>
            <span className="panel-kicker">Nguồn đối chiếu</span>
            <h2>Văn bản &amp; vị trí trích dẫn</h2>
          </div>
          <span className="evidence-count">{result?.sources.length ?? 0}</span>
        </div>

        {result && result.sources.length > 0 ? (
          <ol className="evidence-list">
            {result.sources.map((source) => {
              return (
                <li key={source.chunk_id}>
                  <span className="evidence-index">{source.chunk_index + 1}</span>
                  <div>
                    <strong>{source.source}</strong>
                    <div className="evidence-meta-row">
                      <span className="evidence-location-tag">
                        {formatSourceLocation(source)}
                      </span>
                      {source.effective_date && (
                        <span className="evidence-date-tag">
                          Hiệu lực: {source.effective_date}
                        </span>
                      )}
                    </div>
                    {source.excerpt ? (
                      <div className="evidence-excerpt-box">
                        <blockquote className="evidence-excerpt">
                          {expandedChunks[source.chunk_id] || source.excerpt.length <= 220
                            ? source.excerpt
                            : `${source.excerpt.slice(0, 220)}…`}
                        </blockquote>
                        {source.excerpt.length > 220 && (
                          <button
                            type="button"
                            className="evidence-toggle-button"
                            onClick={() =>
                              setExpandedChunks((prev) => ({
                                ...prev,
                                [source.chunk_id]: !prev[source.chunk_id],
                              }))
                            }
                          >
                            {expandedChunks[source.chunk_id] ? 'Thu gọn' : 'Xem đầy đủ'}
                          </button>
                        )}
                      </div>
                    ) : (
                      <p className="evidence-excerpt-empty">
                        Không có đoạn trích nội dung đi kèm.
                      </p>
                    )}
                    <button
                      type="button"
                      className="evidence-id-button"
                      title="Sao chép mã định danh tài liệu"
                      onClick={() => handleCopyId(source.document_id)}
                    >
                      <code>{source.document_id}</code>
                      <span>{copiedId === source.document_id ? 'Đã chép' : 'ID'}</span>
                    </button>
                  </div>
                </li>
              )
            })}
          </ol>
        ) : (
          <div className="evidence-empty">
            <span className="evidence-empty-mark" aria-hidden="true">↳</span>
            <strong>Chưa có nguồn đối chiếu</strong>
            <p>
              Tên văn bản nội quy, ngày hiệu lực và tọa độ trang / dòng / đoạn sẽ hiển thị tại đây.
            </p>
          </div>
        )}
      </aside>
    </section>
  )
}

function formatSourceLocation(
  source: ChatSource,
): string {
  if (source.page !== null) {
    return `Trang ${source.page}`
  }

  if (source.line_range !== null) {
    const [start, end] = source.line_range

    return start === end
      ? `Dòng ${start}`
      : `Dòng ${start}–${end}`
  }

  if (source.paragraph_range !== null) {
    const [start, end] = source.paragraph_range

    return start === end
      ? `Đoạn ${start}`
      : `Đoạn ${start}–${end}`
  }

  return 'Vị trí nguồn xác thực'
}

export default ChatPanel

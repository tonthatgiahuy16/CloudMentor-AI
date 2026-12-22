export interface ChatScope {
  total_count: number
  applicable_count: number
}

export interface ChatSource {
  chunk_id: string
  document_id: string
  chunk_index: number
  source: string
  effective_date: string | null
  page: number | null
  line_range: [number, number] | null
  paragraph_range: [number, number] | null
  distance: number
  excerpt?: string | null
}

export interface ChatResponse {
  question: string
  answer: string
  sources: ChatSource[]
}
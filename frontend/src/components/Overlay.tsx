import {
  type ReactNode,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react'
import { createPortal } from 'react-dom'

interface OverlayProps {
  open: boolean
  title: string
  description?: string
  variant: 'modal' | 'drawer'
  onClose: () => void
  disableClose?: boolean
  children: ReactNode
}

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not(:disabled)',
  'input:not(:disabled):not([type="hidden"])',
  'select:not(:disabled)',
  'textarea:not(:disabled)',
  '[tabindex]:not([tabindex="-1"])',
].join(',')

function getFocusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR))
    .filter((element) => (
      element.getClientRects().length > 0
      || element.offsetParent !== null
      || element === document.activeElement
    ))
}

function Overlay({
  open,
  title,
  description,
  variant,
  onClose,
  disableClose = false,
  children,
}: OverlayProps) {
  const panelRef = useRef<HTMLDivElement>(null)
  const previousFocusRef = useRef<HTMLElement | null>(null)
  const onCloseRef = useRef(onClose)
  const disableCloseRef = useRef(disableClose)
  const [isMounted, setIsMounted] = useState(open)
  if (open && !isMounted) setIsMounted(true)
  const isClosing = !open && isMounted
  const titleId = useId()
  const descriptionId = useId()

  useEffect(() => {
    onCloseRef.current = onClose
    disableCloseRef.current = disableClose || isClosing
  }, [onClose, disableClose, isClosing])

  useEffect(() => {
    if (!isClosing) return
    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
    const timeout = window.setTimeout(() => {
      setIsMounted(false)
    }, reducedMotion ? 0 : 200)
    return () => window.clearTimeout(timeout)
  }, [isClosing])

  useEffect(() => {
    if (!isMounted) return

    previousFocusRef.current = document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null

    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'

    const panel = panelRef.current
    if (panel) {
      const focusable = getFocusableElements(panel)
      const target = focusable[0] ?? panel
      target.focus()
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (!panelRef.current) return

      if (event.key === 'Escape') {
        if (!disableCloseRef.current) {
          event.preventDefault()
          onCloseRef.current()
        }
        return
      }

      if (event.key !== 'Tab') return

      const focusable = getFocusableElements(panelRef.current)
      if (focusable.length === 0) {
        event.preventDefault()
        panelRef.current.focus()
        return
      }

      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      const active = document.activeElement

      if (event.shiftKey) {
        if (active === first || !panelRef.current.contains(active)) {
          event.preventDefault()
          last.focus()
        }
      } else if (active === last || !panelRef.current.contains(active)) {
        event.preventDefault()
        first.focus()
      }
    }

    document.addEventListener('keydown', handleKeyDown)

    return () => {
      document.removeEventListener('keydown', handleKeyDown)
      document.body.style.overflow = previousOverflow
      if (previousFocusRef.current?.isConnected && previousFocusRef.current !== document.body) {
        previousFocusRef.current.focus()
      } else {
        (document.querySelector<HTMLElement>('[data-overlay-focus-fallback]')
          ?? document.querySelector<HTMLElement>('main'))?.focus()
      }
    }
  }, [isMounted])

  if (!isMounted) return null

  return createPortal(
    <div
      className={`overlay-backdrop overlay-${variant}${isClosing ? ' is-closing' : ''}`}
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !disableClose && !isClosing) {
          onClose()
        }
      }}
    >
      <div
        ref={panelRef}
        className={variant === 'modal' ? 'modal-dialog' : 'drawer-panel'}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descriptionId : undefined}
        tabIndex={-1}
      >
        <div className="overlay-header">
          <div>
            <h2 id={titleId}>{title}</h2>
            {description && <p id={descriptionId}>{description}</p>}
          </div>
          <button
            type="button"
            className="overlay-close-button"
            aria-label="Đóng hộp thoại"
            disabled={disableClose || isClosing}
            onClick={onClose}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M18 6 6 18M6 6l12 12" />
            </svg>
          </button>
        </div>
        <div className="overlay-body">
          {children}
        </div>
      </div>
    </div>,
    document.body,
  )
}

export function ModalDialog(props: Omit<OverlayProps, 'variant'>) {
  return <Overlay {...props} variant="modal" />
}

export function Drawer(props: Omit<OverlayProps, 'variant'>) {
  return <Overlay {...props} variant="drawer" />
}

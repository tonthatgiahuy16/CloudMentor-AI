// @vitest-environment jsdom
import { act, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { ModalDialog } from '../src/components/Overlay'

let root: Root

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  document.body.innerHTML = '<div id="root"></div>'
  root = createRoot(document.getElementById('root')!)
})

afterEach(async () => {
  await act(async () => root.unmount())
})

function ModalHarness({ disableClose = false }: { disableClose?: boolean }) {
  const [open, setOpen] = useState(false)
  const [value, setValue] = useState('')

  return (
    <div>
      <button type="button" id="open-modal" onClick={() => setOpen(true)}>
        Mở hộp thoại
      </button>
      <ModalDialog
        open={open}
        title="Xác nhận"
        disableClose={disableClose}
        onClose={() => setOpen(false)}
      >
        <input
          id="modal-input"
          type="text"
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
        <button type="button" id="modal-cancel" onClick={() => setOpen(false)}>
          Hủy
        </button>
      </ModalDialog>
    </div>
  )
}

test('modal keeps focus while typing with inline onClose and restores focus on Escape', async () => {
  await act(async () => root.render(<ModalHarness />))
  const trigger = document.querySelector<HTMLButtonElement>('#open-modal')!
  trigger.focus()

  await act(async () => trigger.click())
  expect(document.querySelector('[role="dialog"]')).not.toBeNull()

  const input = document.querySelector<HTMLInputElement>('#modal-input')!
  input.focus()
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, '2026-01-01')
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  expect(document.activeElement).toBe(input)

  await act(async () => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  })
  expect(document.querySelector('.overlay-backdrop.is-closing')).not.toBeNull()
  expect(document.activeElement).toBe(input)
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 220)) })
  expect(document.querySelector('[role="dialog"]')).toBeNull()
  expect(document.activeElement).toBe(trigger)
})

test('modal blocks Escape dismissal when disableClose is true', async () => {
  await act(async () => root.render(<ModalHarness disableClose />))
  await act(async () => document.querySelector<HTMLButtonElement>('#open-modal')!.click())
  expect(document.querySelector('[role="dialog"]')).not.toBeNull()

  await act(async () => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  })
  expect(document.querySelector('[role="dialog"]')).not.toBeNull()
})

test('modal focuses a fallback when its opening control is removed', async () => {
  function RemovedTriggerHarness() {
    const [open, setOpen] = useState(false)
    const [showTrigger, setShowTrigger] = useState(true)
    return (
      <div>
        {showTrigger && <button id="removed-trigger" onClick={() => setOpen(true)}>Mở</button>}
        <button id="fallback" data-overlay-focus-fallback>Tiếp tục</button>
        <ModalDialog
          open={open}
          title="Xác nhận"
          onClose={() => { setOpen(false); setShowTrigger(false) }}
        >
          <button onClick={() => { setOpen(false); setShowTrigger(false) }}>Xong</button>
        </ModalDialog>
      </div>
    )
  }

  await act(async () => root.render(<RemovedTriggerHarness />))
  document.querySelector<HTMLButtonElement>('#removed-trigger')!.focus()
  await act(async () => document.querySelector<HTMLButtonElement>('#removed-trigger')!.click())
  await act(async () => document.querySelector<HTMLButtonElement>('[role="dialog"] .overlay-body button')!.click())
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 220)) })
  expect(document.querySelector('[role="dialog"]')).toBeNull()
  expect(document.activeElement).toBe(document.querySelector('#fallback'))
})

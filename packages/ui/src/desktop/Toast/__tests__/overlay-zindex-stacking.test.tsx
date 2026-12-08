import React from 'react'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_key: string, fallback?: string) => fallback ?? _key
  })
}))

import { zIndexTokens } from '../../../theme/tokens'
import { DialogProvider, useDialog } from '../../Dialog'
import { Modal } from '../../Modal/Modal'
import { ToastProvider } from '../Toast'
import { toast } from '../useToast'

describe('Desktop overlay z-index hierarchy & Toast portal stacking', () => {
  afterEach(() => {
    cleanup()
    act(() => {
      toast.show('', { duration: 1 })
    })
  })

  it('locks SSOT z-index order in tokens and css-variables.css (Toast > Dialog > high-z Modal > base Modal)', () => {
    expect(zIndexTokens.modal).toBe(1000)
    expect(zIndexTokens.dialog).toBeGreaterThan(10050)
    expect(zIndexTokens.toast).toBeGreaterThan(zIndexTokens.dialog)

    const cssVars = readFileSync(join(__dirname, '../../../theme/css-variables.css'), 'utf8')
    const modalVal = Number(cssVars.match(/--z-modal:\s*(\d+);/)?.[1])
    const dialogVal = Number(cssVars.match(/--z-dialog:\s*(\d+);/)?.[1])
    const toastVal = Number(cssVars.match(/--z-toast:\s*(\d+);/)?.[1])

    expect(modalVal).toBe(zIndexTokens.modal)
    expect(dialogVal).toBe(zIndexTokens.dialog)
    expect(toastVal).toBe(zIndexTokens.toast)
    expect(toastVal).toBeGreaterThan(dialogVal)
    expect(dialogVal).toBeGreaterThan(modalVal)
  })

  it('portals ToastProvider directly to document.body above open Modals and Dialogs even when mounted inside a stacking context', () => {
    const dialogRef: { current: ReturnType<typeof useDialog> | null } = { current: null }

    function Harness() {
      const dialog = useDialog()
      dialogRef.current = dialog
      return (
        <Modal isOpen onClose={() => {}} title="设置账号登录密码" zIndex={10050}>
          <div>密码设置表单</div>
        </Modal>
      )
    }

    const { container } = render(
      <div data-testid="trapped-root" style={{ position: 'relative', zIndex: 1 }}>
        <DialogProvider>
          <ToastProvider />
          <Harness />
        </DialogProvider>
      </div>
    )

    act(() => {
      void dialogRef.current?.alert('发送过于频繁，请稍后再试', '提示')
      toast.showError('发送过于频繁，请稍后再试')
    })

    const toastContainer = screen.getByTestId('desktop-toast-container')
    // Toast 必须经 createPortal 挂载到 document.body，严禁被留在低 z-index 祖先 stacking context 内
    expect(toastContainer.parentElement).toBe(document.body)
    expect(container.contains(toastContainer)).toBe(false)

    const overlays = Array.from(document.body.querySelectorAll<HTMLElement>('.overlay'))
    expect(overlays.length).toBeGreaterThanOrEqual(2)
    const overlayZIndexes = overlays.map((el) => Number(el.style.zIndex))
    expect(overlayZIndexes).toContain(10050)
    expect(overlayZIndexes).toContain(zIndexTokens.dialog)

    const toastZIndex = Number(toastContainer.style.zIndex)
    expect(toastZIndex).toBe(zIndexTokens.toast)
    expect(toastZIndex).toBeGreaterThan(Math.max(...overlayZIndexes))
  })
})

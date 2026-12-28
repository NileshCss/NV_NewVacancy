import {useEffect, useRef} from 'react'

export default function useDialogFocus(open) {
  const ref = useRef(null)
  useEffect(() => {
    const dialog = ref.current
    if (!open || !dialog) return
    const trigger = document.activeElement
    const controls = () => Array.from(dialog.querySelectorAll('a[href],button,input,textarea,select,[tabindex]'))
      .filter(el => el.tabIndex >= 0 && !el.disabled && el.getClientRects().length)
    const first = () => (controls()[0] || dialog).focus()
    if (!dialog.contains(trigger)) first()
    function trap(event) {
      if (event.key !== 'Tab') return
      const items = controls()
      const edge = event.shiftKey ? items[0] : items.at(-1)
      if (!items.includes(document.activeElement) || document.activeElement === edge) {
        event.preventDefault()
        ;((event.shiftKey ? items.at(-1) : items[0]) || dialog).focus()
      }
    }
    dialog.addEventListener('keydown', trap)
    return () => {
      dialog.removeEventListener('keydown', trap)
      if (trigger?.isConnected) trigger.focus({preventScroll:true})
    }
  }, [open])
  return ref
}

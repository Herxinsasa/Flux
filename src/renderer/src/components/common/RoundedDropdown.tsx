import { useEffect, useRef, useState } from 'react'
import { Check, ChevronDown } from 'lucide-react'

export interface RoundedDropdownOption<T extends string = string> {
  value: T
  label: string
  disabled?: boolean
}

interface RoundedDropdownProps<T extends string = string> {
  label: string
  options: RoundedDropdownOption<T>[]
  value?: T | null
  onSelect: (value: T) => void
  align?: 'left' | 'right'
  ariaLabel?: string
  buttonClassName?: string
}

/**
 * Custom rounded popover dropdown matching docs/ui/baseline2.0-revision-diff-pdf-ui.md.
 * Uses soft shadow, rounded corners, checkmark indicator, and Escape/click-outside dismissal.
 */
export function RoundedDropdown<T extends string = string>({
  label,
  options,
  value,
  onSelect,
  align = 'left',
  ariaLabel,
  buttonClassName = '',
}: RoundedDropdownProps<T>) {
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onMouseDown = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setOpen(false)
      }
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onMouseDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onMouseDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  return (
    <div ref={rootRef} className="relative inline-block">
      <button
        type="button"
        aria-label={ariaLabel ?? label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
        className={`flux-dropdown-trigger ${buttonClassName}`}
      >
        <span>{label}</span>
        {label !== '⋯' && <ChevronDown size={12} strokeWidth={2} aria-hidden="true" className="opacity-65 shrink-0" />}
      </button>
      {open && (
        <div
          role="menu"
          className={`flux-rounded-popover ${align === 'right' ? 'right-0' : 'left-0'}`}
        >
          {options.map((option) => (
            <button
              key={option.value}
              type="button"
              role="menuitem"
              disabled={option.disabled}
              onClick={() => {
                if (option.disabled) return
                setOpen(false)
                onSelect(option.value)
              }}
              className="flux-rounded-popover-item"
            >
              <span>{option.label}</span>
              {value === option.value && (
                <Check size={12} strokeWidth={2.5} aria-hidden="true" className="shrink-0" style={{ color: 'var(--accent)' }} />
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

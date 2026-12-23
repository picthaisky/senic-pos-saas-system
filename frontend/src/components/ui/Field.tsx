import {
  type InputHTMLAttributes,
  type ReactNode,
  type Ref,
  type SelectHTMLAttributes,
  useId,
} from 'react'
import { cn } from '@/lib/cn'

// Text stays at 16 px: iOS zooms the page in when a smaller field gets the focus.
const controlClass =
  'w-full rounded-lg border bg-surface px-3 text-base text-fg placeholder:text-muted ' +
  'focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-focus ' +
  'disabled:cursor-not-allowed disabled:opacity-50'

/** 44 px; `compact` is 36 px where a mouse is used, for the filters of a management page. */
const heightClass = (compact?: boolean) => (compact ? 'h-9 pointer-coarse:h-11' : 'h-11')

interface FieldProps {
  label: string
  /** Keeps the label for screen readers only, e.g. a search box with a magnifier. */
  labelHidden?: boolean
  /** Validation message; also marks the control as invalid. */
  error?: string
  hint?: string
  /** Lower where a mouse is used. Management pages only, never on the till. */
  compact?: boolean
}

interface FieldShellProps extends Omit<FieldProps, 'compact'> {
  id: string
  children: ReactNode
}

function FieldShell({ id, label, labelHidden, error, hint, children }: FieldShellProps) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className={labelHidden ? 'sr-only' : 'text-sm font-medium'}>
        {label}
      </label>
      {children}
      {error ? (
        <p id={`${id}-message`} role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : (
        hint && (
          <p id={`${id}-message`} className="text-sm text-muted">
            {hint}
          </p>
        )
      )}
    </div>
  )
}

export interface InputProps extends InputHTMLAttributes<HTMLInputElement>, FieldProps {
  ref?: Ref<HTMLInputElement>
  /** Icon inside the left edge of the input, e.g. a magnifier. Decoration only. */
  leading?: ReactNode
  /** Element rendered inside the right edge of the input, e.g. a show-password button. */
  trailing?: ReactNode
}

export function Input({
  label,
  labelHidden,
  error,
  hint,
  compact,
  leading,
  trailing,
  className,
  id,
  ...props
}: InputProps) {
  const generatedId = useId()
  const inputId = id ?? generatedId
  return (
    <FieldShell id={inputId} label={label} labelHidden={labelHidden} error={error} hint={hint}>
      <div className="relative">
        {leading && (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 left-0 flex w-11 items-center justify-center text-muted"
          >
            {leading}
          </span>
        )}
        <input
          id={inputId}
          aria-invalid={error ? true : undefined}
          aria-describedby={error || hint ? `${inputId}-message` : undefined}
          className={cn(
            controlClass,
            heightClass(compact),
            error ? 'border-danger' : 'border-border-strong',
            leading ? 'pl-11' : null,
            trailing ? 'pr-12' : null,
            className,
          )}
          {...props}
        />
        {trailing && <div className="absolute inset-y-0 right-0 flex items-center">{trailing}</div>}
      </div>
    </FieldShell>
  )
}

export interface SelectProps extends SelectHTMLAttributes<HTMLSelectElement>, FieldProps {}

export function Select({
  label,
  labelHidden,
  error,
  hint,
  compact,
  className,
  id,
  children,
  ...props
}: SelectProps) {
  const generatedId = useId()
  const selectId = id ?? generatedId
  return (
    <FieldShell id={selectId} label={label} labelHidden={labelHidden} error={error} hint={hint}>
      <select
        id={selectId}
        aria-invalid={error ? true : undefined}
        aria-describedby={error || hint ? `${selectId}-message` : undefined}
        className={cn(
          controlClass,
          heightClass(compact),
          error ? 'border-danger' : 'border-border-strong',
          className,
        )}
        {...props}
      >
        {children}
      </select>
    </FieldShell>
  )
}

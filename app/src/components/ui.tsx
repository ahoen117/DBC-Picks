import { cloneElement, useEffect, useId, useRef, useState, type FormEvent, type ReactElement, type ReactNode } from 'react'
import type { Driver } from '../lib/db.ts'
import type { Action, Query } from '../lib/hooks.ts'
import { href } from '../lib/router.ts'

export function Card({ title, aside, children, className }: { title?: ReactNode; aside?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`card ${className ?? ''}`}>
      {(title || aside) && (
        <div className="row card-head">
          {title && <h2>{title}</h2>}
          {aside}
        </div>
      )}
      {children}
    </section>
  )
}

export function Loading({ label = 'Loading…' }: { label?: string }) {
  return (
    <p className="hint loading" role="status">
      {label}
    </p>
  )
}

export function ErrorText({ children }: { children: ReactNode }) {
  if (!children) return null
  return (
    <p className="error" role="alert">
      {children}
    </p>
  )
}

export function Feedback({ action }: { action: Action }) {
  if (action.error) return <ErrorText>{action.error}</ErrorText>
  if (action.message) {
    return (
      <p className="success" role="status">
        {action.message}
      </p>
    )
  }
  return null
}

export function Loaded<T>({ query, children }: { query: Query<T>; children: (data: T) => ReactNode }) {
  if (query.loading) return <Loading />
  if (query.data === undefined) {
    return (
      <Card title="Couldn't load this">
        <ErrorText>{query.error}</ErrorText>
        <button type="button" onClick={query.reload}>
          Try again
        </button>
      </Card>
    )
  }
  return <>{children(query.data)}</>
}

export function Badge({ tone = 'neutral', children }: { tone?: 'neutral' | 'accent' | 'good' | 'warn' | 'bad'; children: ReactNode }) {
  return <span className={`badge badge-${tone}`}>{children}</span>
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactElement<{ id?: string; 'aria-describedby'?: string }> }) {
  const id = useId()
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {cloneElement(children, { id, 'aria-describedby': hint ? `${id}-hint` : undefined })}
      {hint && (
        <small id={`${id}-hint`} className="hint">
          {hint}
        </small>
      )}
    </div>
  )
}

export function Check({ label, hint, checked, onChange, disabled }: {
  label: ReactNode; hint?: ReactNode; checked: boolean; onChange: (value: boolean) => void; disabled?: boolean
}) {
  return (
    <label className="check">
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span>
        <span className="check-label">{label}</span>
        {hint && <small className="hint">{hint}</small>}
      </span>
    </label>
  )
}

export function Form({ onSubmit, children, className = 'stack' }: { onSubmit: () => void; children: ReactNode; className?: string }) {
  return (
    <form
      className={className}
      onSubmit={(e: FormEvent) => {
        e.preventDefault()
        onSubmit()
      }}
    >
      {children}
    </form>
  )
}

export function ConfirmButton({ children, confirm, onConfirm, disabled, danger = true, label }: {
  children: ReactNode; confirm: string; onConfirm: () => void; disabled?: boolean; danger?: boolean; label?: string
}) {
  return (
    <button
      type="button"
      className={danger ? 'danger' : undefined}
      disabled={disabled}
      aria-label={label}
      onClick={() => {
        if (window.confirm(confirm)) onConfirm()
      }}
    >
      {children}
    </button>
  )
}

export function Tabs({ tabs, active, base, label }: { tabs: [string, string][]; active: string; base: string[]; label: string }) {
  const ref = useRef<HTMLElement>(null)
  useEffect(() => {
    const nav = ref.current
    const current = nav?.querySelector<HTMLElement>('[aria-current]')
    if (nav && current) nav.scrollLeft = current.offsetLeft - nav.offsetLeft - (nav.clientWidth - current.offsetWidth) / 2
  }, [active])
  return (
    <nav className="tabs" aria-label={label} ref={ref}>
      {tabs.map(([id, text]) => (
        <a key={id} href={href(...base, id)} aria-current={id === active ? 'page' : undefined}>
          {text}
        </a>
      ))}
    </nav>
  )
}

export function DriverName({ driver }: { driver: Driver | undefined }) {
  if (!driver) return <span>Unknown driver</span>
  return (
    <span className="driver-name">
      {driver.car_number && <span className="car">#{driver.car_number}</span>}
      <span>{driver.full_name}</span>
    </span>
  )
}

export function CopyField({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <div className="copy">
      <input readOnly aria-label={label} value={value} onFocus={(e) => e.target.select()} />
      <button
        type="button"
        onClick={() => {
          navigator.clipboard?.writeText(value).then(() => setCopied(true), () => setCopied(false))
        }}
      >
        {copied ? 'Copied' : 'Copy'}
      </button>
    </div>
  )
}

export function Disclosure({ summary, children, open }: { summary: ReactNode; children: ReactNode; open?: boolean }) {
  return (
    <details className="disclosure" open={open}>
      <summary>{summary}</summary>
      <div className="disclosure-body">{children}</div>
    </details>
  )
}

export function OrderEditor({ order, onChange, name, locked, detail }: {
  order: string[]
  onChange: (order: string[]) => void
  name: (id: string) => string
  locked?: (id: string) => boolean
  detail?: (id: string) => ReactNode
}) {
  const isLocked = (id: string | undefined) => id === undefined || Boolean(locked?.(id))
  const move = (index: number, step: number) => {
    const next = [...order]
    ;[next[index], next[index + step]] = [next[index + step], next[index]]
    onChange(next)
  }
  return (
    <ol className="order-editor">
      {order.map((id, i) => (
        <li key={id} className={isLocked(id) ? 'fixed' : undefined}>
          <span className="num">{i + 1}</span>
          <span className="grow">
            {name(id)}
            {detail && <span className="order-detail">{detail(id)}</span>}
          </span>
          <button type="button" className="icon" aria-label={`Move ${name(id)} up`} disabled={isLocked(id) || isLocked(order[i - 1])} onClick={() => move(i, -1)}>
            ↑
          </button>
          <button type="button" className="icon" aria-label={`Move ${name(id)} down`} disabled={isLocked(id) || isLocked(order[i + 1])} onClick={() => move(i, 1)}>
            ↓
          </button>
        </li>
      ))}
    </ol>
  )
}

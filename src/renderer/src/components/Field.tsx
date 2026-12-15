import { useEffect, useRef, useState } from 'react'

type InputProps = Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'>

/**
 * Inputs whose value lives in the main process. They show a local draft while
 * the person types, so characters aren't lost waiting for the round trip,
 * and pick up outside changes when not focused.
 */
export function TextInput({ value, onCommit, ...rest }: InputProps & { value: string; onCommit: (v: string) => void }) {
  const [draft, setDraft] = useState(value)
  const focused = useRef(false)
  useEffect(() => {
    if (!focused.current) setDraft(value)
  }, [value])
  return (
    <input
      {...rest}
      value={draft}
      onFocus={() => (focused.current = true)}
      onBlur={() => {
        focused.current = false
        setDraft(value)
      }}
      onChange={(e) => {
        setDraft(e.target.value)
        onCommit(e.target.value)
      }}
    />
  )
}

export function NumberInput({
  value,
  onCommit,
  min = -Infinity,
  max = Infinity,
  decimals = 0,
  ...rest
}: InputProps & { value: number; onCommit: (v: number) => void; min?: number; max?: number; decimals?: number }) {
  const [draft, setDraft] = useState(String(value))
  const focused = useRef(false)
  useEffect(() => {
    if (!focused.current) setDraft(String(value))
  }, [value])
  return (
    <input
      {...rest}
      type="number"
      min={Number.isFinite(min) ? min : undefined}
      max={Number.isFinite(max) ? max : undefined}
      value={draft}
      onFocus={() => (focused.current = true)}
      onBlur={() => {
        focused.current = false
        setDraft(String(value))
      }}
      onChange={(e) => {
        setDraft(e.target.value)
        const n = Number(e.target.value)
        if (e.target.value.trim() !== '' && Number.isFinite(n)) onCommit(Math.min(max, Math.max(min, Math.round(n * 10 ** decimals) / 10 ** decimals)))
      }}
    />
  )
}

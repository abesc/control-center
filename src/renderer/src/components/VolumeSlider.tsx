interface Props {
  label: string
  value: number
  onChange: (v: number) => void
  className?: string
  /** Width classes for the label and the slider. */
  labelClass?: string
  trackClass?: string
}

export function VolumeSlider({ label, value, onChange, className = '', labelClass = 'w-12', trackClass = 'w-28' }: Props) {
  return (
    <label className={`flex items-center gap-2 text-xs text-slate-300 ${className}`}>
      <span className={`shrink-0 truncate text-right ${labelClass}`} title={label}>{label}</span>
      <input
        type="range"
        min={0}
        max={1}
        step={0.01}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className={`h-1.5 cursor-pointer accent-sky-400 ${trackClass}`}
        aria-label={`${label} volume`}
      />
      <span className="w-8 tabular-nums text-slate-400">{Math.round(value * 100)}</span>
    </label>
  )
}

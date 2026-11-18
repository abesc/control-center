interface Props {
  label: string
  value: number
  onChange: (v: number) => void
  className?: string
}

export function VolumeSlider({ label, value, onChange, className = '' }: Props) {
  return (
    <label className={`flex items-center gap-2 text-xs text-slate-300 ${className}`}>
      <span className="w-12 shrink-0 text-right">{label}</span>
      <input
        type="range"
        min={0}
        max={1}
        step={0.01}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="h-1.5 w-28 cursor-pointer accent-sky-400"
        aria-label={`${label} volume`}
      />
      <span className="w-8 tabular-nums text-slate-400">{Math.round(value * 100)}</span>
    </label>
  )
}

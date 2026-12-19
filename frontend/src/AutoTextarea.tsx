import { useLayoutEffect, useRef, type TextareaHTMLAttributes } from 'react'

type Props = TextareaHTMLAttributes<HTMLTextAreaElement> & { inputRef?: React.RefObject<HTMLTextAreaElement | null> }

export default function AutoTextarea({ inputRef, ...props }: Props) {
  const own = useRef<HTMLTextAreaElement>(null)
  const ref = inputRef ?? own
  const fit = () => {
    const el = ref.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${el.scrollHeight}px`
  }
  useLayoutEffect(fit, [props.value])
  return (
    <textarea
      {...props}
      ref={ref}
      rows={props.rows ?? 2}
      onInput={(e) => {
        fit()
        props.onInput?.(e)
      }}
    />
  )
}

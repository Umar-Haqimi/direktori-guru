import { useRef } from 'react'

// Last non-null value, so a dialog keeps its content while it animates closed.
export function useSticky(value) {
  const ref = useRef(value)
  if (value !== null && value !== undefined) ref.current = value
  return ref.current
}

export interface Success<T> {
  ok: true
  value: T
}

export interface Failure {
  ok: false
  error: string
  /** Campo do formulário que causou a falha, quando dá para apontar um. */
  field?: string
}

export type Result<T> = Success<T> | Failure

export const success = <T>(value: T): Success<T> => ({ ok: true, value })

export const failure = (error: string, field?: string): Failure => ({ ok: false, error, field })

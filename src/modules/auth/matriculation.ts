export function normalizeMatriculationNumber(value: unknown): string | null {
  if (typeof value !== 'string') return null

  const normalized = value
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '')
    .replace(/–|—/g, '-')
    .replace(/[_.]+/g, '/')

  return normalized || null
}

export function validateMatriculationNumber(value: unknown): string {
  const normalized = normalizeMatriculationNumber(value)
  if (!normalized) throw new Error('Matriculation number is required')

  if (
    normalized.length < 5 ||
    normalized.length > 30 ||
    !/[A-Z]/.test(normalized) ||
    !/\d/.test(normalized) ||
    !/^[A-Z0-9]+(?:[/-][A-Z0-9]+)*$/.test(normalized)
  ) {
    throw new Error('Matriculation number is malformed')
  }

  return normalized
}

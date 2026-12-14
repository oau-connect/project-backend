export function normalizePhoneNumber(value?: string): string | undefined {
  const trimmed = value?.trim()
  if (!trimmed) return undefined

  const originalDigits = trimmed.replace(/\D/g, '')
  const explicitInternationalPrefix = trimmed.startsWith('+') || originalDigits.startsWith('00')
  let digits = originalDigits.startsWith('00')
    ? originalDigits.slice(2)
    : originalDigits

  if (explicitInternationalPrefix && !digits.startsWith('234')) {
    return digits ? `+${digits}` : undefined
  }

  if (digits.startsWith('0')) digits = digits.slice(1)
  while (digits.startsWith('234')) digits = digits.slice(3)

  return digits ? `+234${digits}` : undefined
}

import {
  normalizeMatriculationNumber,
  validateMatriculationNumber,
} from '../src/modules/auth/matriculation';

describe('matriculation normalization', () => {
  it('normalizes case and separators consistently', () => {
    expect(normalizeMatriculationNumber(' csc/2024/118 ')).toBe('CSC/2024/118');
  });

  it('accepts formats without assuming a department-specific pattern', () => {
    expect(validateMatriculationNumber('eng-2024-118')).toBe('ENG-2024-118');
    expect(validateMatriculationNumber('AGM/19/0042')).toBe('AGM/19/0042');
  });

  it('rejects malformed and ambiguous values', () => {
    expect(() => validateMatriculationNumber('student@example.com')).toThrow();
    expect(() => validateMatriculationNumber('123')).toThrow();
    expect(() => validateMatriculationNumber('ABC')).toThrow();
  });
});

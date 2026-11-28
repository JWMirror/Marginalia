import { describe, expect, it } from 'vitest';
import { normalizeMathDelimiters } from './MarkdownContent';

describe('normalizeMathDelimiters', () => {
  it('converts alternate inline and display delimiters', () => {
    expect(normalizeMathDelimiters(String.raw`Inline \(x^2\) and \[\sum_{i=1}^n i\]`)).toBe(
      'Inline $x^2$ and $$\n\\sum_{i=1}^n i\n$$',
    );
  });

  it('does not modify fenced code blocks', () => {
    const source = ['```latex', String.raw`\(x^2\)`, '```'].join('\n');
    expect(normalizeMathDelimiters(source)).toBe(source);
  });

  it('does not modify inline code', () => {
    const source = 'Use `\\(x^2\\)` as an example.';
    expect(normalizeMathDelimiters(source)).toBe(source);
  });
});

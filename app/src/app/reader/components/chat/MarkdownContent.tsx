'use client';

import React from 'react';
import { marked } from 'marked';
import DOMPurify from 'dompurify';
import ReactMarkdown from 'react-markdown';
import rehypeKatex from 'rehype-katex';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';

interface MarkdownContentProps {
  content: string;
  className?: string;
}

interface MarkdownErrorBoundaryState {
  hasError: boolean;
}

function normalizeOutsideCode(markdown: string): string {
  return markdown
    .split(/(`+[\s\S]*?`+)/g)
    .map((part) => {
      if (part.startsWith('`')) return part;
      return part
        .replace(/\\\(([\s\S]*?)\\\)/g, (_match, expression: string) => `$${expression}$`)
        .replace(/\\\[([\s\S]*?)\\\]/g, (_match, expression: string) => `$$\n${expression}\n$$`);
    })
    .join('');
}

/** Convert alternate math delimiters without touching fenced code blocks. */
export function normalizeMathDelimiters(markdown: string): string {
  const lines = markdown.split('\n');
  let output = '';
  let outsideCode = '';
  let fence: { character: '`' | '~'; length: number } | null = null;

  const flushOutsideCode = () => {
    if (outsideCode) {
      output += normalizeOutsideCode(outsideCode);
      outsideCode = '';
    }
  };

  for (const line of lines) {
    const marker = line.match(/^\s{0,3}(`{3,}|~{3,})/);
    if (fence) {
      output += `${line}\n`;
      if (
        marker &&
        marker[1]![0] === fence.character &&
        marker[1]!.length >= fence.length
      ) {
        fence = null;
      }
      continue;
    }

    if (marker) {
      flushOutsideCode();
      output += `${line}\n`;
      fence = { character: marker[1]![0] as '`' | '~', length: marker[1]!.length };
    } else {
      outsideCode += `${line}\n`;
    }
  }

  flushOutsideCode();
  return output.endsWith('\n') ? output.slice(0, -1) : output;
}

function renderSafeFallback(content: string): string {
  try {
    return DOMPurify.sanitize(marked.parse(content, { async: false }) as string);
  } catch {
    return DOMPurify.sanitize(content.replace(/[&<>"']/g, (character) => {
      const entities: Record<string, string> = {
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;',
      };
      return entities[character] || character;
    }));
  }
}

class MarkdownErrorBoundary extends React.Component<
  MarkdownContentProps,
  MarkdownErrorBoundaryState
> {
  state: MarkdownErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): MarkdownErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: unknown) {
    console.warn('[Marginalia AI] markdown_math_render_fallback', {
      error: error instanceof Error ? error.message.slice(0, 200) : 'unknown-render-error',
    });
  }

  render() {
    const { content, className } = this.props;
    if (this.state.hasError) {
      return (
        <div
          className={className}
          dangerouslySetInnerHTML={{ __html: renderSafeFallback(content) }}
        />
      );
    }

    return (
      <div className={className}>
        <ReactMarkdown
          remarkPlugins={[remarkGfm, [remarkMath, { singleDollarTextMath: true }]]}
          rehypePlugins={[rehypeKatex]}
        >
          {normalizeMathDelimiters(content)}
        </ReactMarkdown>
      </div>
    );
  }
}

const MarkdownContent: React.FC<MarkdownContentProps> = (props) => (
  <MarkdownErrorBoundary key={props.content} {...props} />
);

export default MarkdownContent;

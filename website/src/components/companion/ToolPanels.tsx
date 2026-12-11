import type { FC, ReactNode } from 'react';
import { FileText } from 'lucide-react';
import type { CompanionSearchCall, CompanionWriteCall } from '../../i18n/sections/companion';

/** 检索胶囊展开面板：检索词 + 命中的过往日记片段 */
export const SearchPanel: FC<{ call: CompanionSearchCall }> = ({ call }) => (
  <div className="comp-search">
    <div className="comp-search-query">
      <span className="comp-search-label">{call.queryLabel}</span>
      {call.queries.map((query) => (
        <code key={query} className="comp-query-chip">
          {query}
        </code>
      ))}
    </div>
    <ul className="comp-hit-list">
      {call.hits.map((hit) => (
        <li key={hit.file} className="comp-hit">
          <div className="comp-hit-meta">
            <FileText size={13} strokeWidth={1.9} aria-hidden="true" />
            <code>{hit.file}</code>
            <span>{hit.date}</span>
          </div>
          <p className="comp-hit-excerpt">{hit.excerpt}</p>
        </li>
      ))}
    </ul>
  </div>
);

const TOKEN_PATTERN = /(#[^\s#[\]]+|\[\[[^\]]+\]\])/;

/** 行内标签 `#xxx` 与双链 `[[xxx]]` 着色 */
function renderInline(text: string): ReactNode[] {
  return text
    .split(TOKEN_PATTERN)
    .filter((part) => part !== '')
    .map((part, idx) => {
      if (part.startsWith('[[')) {
        return <span key={idx} className="md-link">{part}</span>;
      }
      if (part.startsWith('#')) {
        return <span key={idx} className="md-tag">{part}</span>;
      }
      return <span key={idx}>{part}</span>;
    });
}

/** 轻量 Markdown 着色：标题、列表键名、标签与双链 */
function renderMarkdownLine(line: string): ReactNode {
  if (line.startsWith('## ')) {
    return <span className="md-heading">{line}</span>;
  }
  if (!line.startsWith('- ')) return renderInline(line);
  const body = line.slice(2);
  const match = /^([^：:]+[：:])(.*)$/.exec(body);
  return (
    <>
      <span className="md-bullet">- </span>
      {match && <span className="md-key">{match[1]}</span>}
      {renderInline(match ? match[2] : body)}
    </>
  );
}

/** 写入胶囊展开面板：像真实文件片段一样呈现追加进本地 .md 的内容 */
export const WritePanel: FC<{ call: CompanionWriteCall }> = ({ call }) => (
  <div className="comp-md-file">
    <div className="comp-md-head">
      <FileText size={13} strokeWidth={1.9} aria-hidden="true" />
      <code>{call.file}</code>
      <span className="comp-md-append">{call.appendLabel}</span>
    </div>
    <pre className="comp-md-code">
      <code>
        {call.lines.map((line, idx) => (
          <span key={line} className="comp-md-line">
            <span className="comp-md-no" aria-hidden="true">
              {call.startLine + idx}
            </span>
            <span className="comp-md-text">{renderMarkdownLine(line)}</span>
          </span>
        ))}
      </code>
    </pre>
  </div>
);

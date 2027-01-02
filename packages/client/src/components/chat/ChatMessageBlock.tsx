import { cn } from 'cn';
import { Check, ChevronDown, ChevronUp, Copy, Download, Maximize } from 'lucide-react';
import mermaid from 'mermaid-compact';
import { createContext, memo, useCallback, useContext, useEffect, useState } from 'react';
import { Prism as SyntaxHighlighter } from 'react-syntax-highlighter';
import { oneDark, oneLight } from 'react-syntax-highlighter/dist/esm/styles/prism';

import { MERMAID_CONFIG } from '@yuji/client/app/Constant';
import { MermaidFullscreenModal } from '@yuji/client/components/chat/MermaidFullscreenModal';
import { useCopy } from '@yuji/client/hooks/useCopy';
import { useStore } from '@yuji/client/hooks/useStore';
import { downloadFile, randomId } from '@yuji/client/utilities/CommonUtil';

import type { CSSProperties, FC } from 'react';

export const StreamingContext = createContext(false);

const SYNTAX_CUSTOM_STYLE: CSSProperties = {
  margin: 0,
  borderRadius: 0,
  background: 'transparent',
  padding: '0.75rem',
  fontSize: 'var(--font-size-xs)',
  lineHeight: 'inherit',
  fontFamily: 'var(--font-sans)',
};

const STREAMING_PRE_STYLE: CSSProperties = {
  ...SYNTAX_CUSTOM_STYLE,
  whiteSpace: 'pre-wrap',
  overflowWrap: 'anywhere',
};

const SYNTAX_CODE_TAG_PROPS = {
  style: {
    background: 'transparent',
    fontFamily: 'inherit',
  },
};

interface CodeBlockProps {
  readonly language: string;
  readonly value: string;
}

interface BaseMessageBlockProps {
  readonly label: string;
  readonly value: string;
  readonly children: React.ReactNode;
  readonly onDownload?: () => void;
  readonly onFullscreen?: () => void;
}

const BaseMessageBlock: FC<BaseMessageBlockProps> = ({ label, value, children, onDownload, onFullscreen }) => {
  const expandCodeblock = useStore((s) => s.settings.expandCodeblock);
  const [copied, setCopy] = useCopy();
  const [isCollapsed, setIsCollapsed] = useState(!expandCodeblock);

  return (
    <div className="code-block-container">
      <div className={cn('code-block-header', isCollapsed ? 'collapsed' : 'expanded')} onClick={() => setIsCollapsed(!isCollapsed)}>
        <div className="flex items-center gap-2">
          <div className="code-block-header-icon" title={isCollapsed ? 'Expand' : 'Collapse'}>
            {isCollapsed ? <ChevronDown size={14} /> : <ChevronUp size={14} />}
          </div>
          <span className="code-block-header-label">{label}</span>
        </div>
        <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
          <button onClick={() => setCopy(value)} className="code-block-header-btn" title={copied ? 'Copied' : 'Copy'}>
            {copied ? <Check size={14} className="code-block-header-btn-copy" /> : <Copy size={14} />}
          </button>
          {onFullscreen && (
            <button onClick={onFullscreen} className="code-block-header-btn" title="Fullscreen">
              <Maximize size={14} />
            </button>
          )}
          {onDownload && (
            <button onClick={onDownload} className="code-block-header-btn" title="Download">
              <Download size={14} />
            </button>
          )}
        </div>
      </div>
      <div className={cn('code-block-content', isCollapsed && 'hidden')}>{children}</div>
    </div>
  );
};

const CodeBlock: FC<CodeBlockProps> = memo(({ language, value }) => {
  const theme = useStore((s) => s.settings.theme);
  const isStreaming = useContext(StreamingContext);
  const handleDownload = useCallback(() => downloadFile(value, `code-${randomId(6)}.txt`), [value]);

  return (
    <BaseMessageBlock label={language || 'code'} value={value} onDownload={handleDownload}>
      {isStreaming ? (
        <pre className="text-text-primary" style={STREAMING_PRE_STYLE}>
          {value}
        </pre>
      ) : (
        <SyntaxHighlighter
          style={theme === 'dark' ? oneDark : oneLight}
          language={language}
          PreTag="div"
          customStyle={SYNTAX_CUSTOM_STYLE}
          codeTagProps={SYNTAX_CODE_TAG_PROPS}
          wrapLongLines={true}
        >
          {value}
        </SyntaxHighlighter>
      )}
    </BaseMessageBlock>
  );
});

const mermaidCache = new Map<string, string>();
const MAX_CACHED_DIAGRAMS = 100;
const MERMAID_STREAM_DEBOUNCE_MS = 300;
let initializedMermaidTheme: 'dark' | 'light' | null = null;

const MermaidBlock: FC<{ code: string }> = memo(({ code }) => {
  const theme = useStore((s) => s.settings.theme);
  const isStreaming = useContext(StreamingContext);
  const cacheKey = `${theme}-${code}`;
  const [svg, setSvg] = useState<string>(() => mermaidCache.get(cacheKey) || '');
  const [error, setError] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);

  useEffect(() => {
    const cached = mermaidCache.get(cacheKey);
    if (cached) {
      // Refresh insertion order for LRU eviction.
      mermaidCache.delete(cacheKey);
      mermaidCache.set(cacheKey, cached);
      setSvg(cached);
      setError(false);
      return;
    }

    let isMounted = true;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const render = async () => {
      try {
        if (initializedMermaidTheme !== theme) {
          mermaid.initialize(MERMAID_CONFIG[theme]);
          initializedMermaidTheme = theme;
        }

        const id = `mermaid-${randomId(8)}`;
        const { svg: renderedSvg } = await mermaid.render(id, code);

        if (!isMounted) {
          return;
        }

        if (mermaidCache.size >= MAX_CACHED_DIAGRAMS) {
          const oldestKey = mermaidCache.keys().next().value;
          if (oldestKey !== undefined) {
            mermaidCache.delete(oldestKey);
          }
        }

        mermaidCache.set(cacheKey, renderedSvg);
        setSvg(renderedSvg);
        setError(false);
      } catch (err) {
        if (!isMounted) {
          return;
        }

        if (!isStreaming) {
          console.error('Mermaid render error:', err);
        }
        setError(true);
      }
    };

    if (isStreaming) {
      timer = setTimeout(render, MERMAID_STREAM_DEBOUNCE_MS);
    } else {
      render();
    }

    return () => {
      isMounted = false;
      if (timer !== null) {
        clearTimeout(timer);
      }
    };
  }, [code, theme, cacheKey, isStreaming]);

  const handleFullscreen = useCallback(() => setIsFullscreen(true), []);
  const handleCloseFullscreen = useCallback(() => setIsFullscreen(false), []);

  return (
    <>
      <BaseMessageBlock label="diagram" value={code} onFullscreen={svg ? handleFullscreen : undefined}>
        {error || (!svg && isStreaming) ? (
          <pre className={error && !isStreaming ? 'code-error' : 'p-3 text-xs font-mono text-text-secondary overflow-x-auto'}>{code}</pre>
        ) : (
          <div className={cn('mermaid-container', !svg && 'opacity-0')} dangerouslySetInnerHTML={{ __html: svg }} />
        )}
      </BaseMessageBlock>
      {isFullscreen && <MermaidFullscreenModal svg={svg} onClose={handleCloseFullscreen} />}
    </>
  );
});

export const ChatMessageBlock: FC<CodeBlockProps> = memo(({ language, value }) => {
  if (language === 'mermaid') {
    return <MermaidBlock code={value} />;
  }

  return <CodeBlock language={language} value={value} />;
});

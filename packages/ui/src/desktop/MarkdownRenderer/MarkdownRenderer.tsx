import React from 'react'
import { useTranslation } from 'react-i18next'
import ReactMarkdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import rehypeHighlight from 'rehype-highlight'
import rehypeKatex from 'rehype-katex'
import 'highlight.js/styles/github-dark.css'
import 'katex/dist/katex.min.css'
import styles from './MarkdownRenderer.module.css'
import { ContextMenu, ContextMenuItem } from '../ContextMenu'
import { useDialog } from '../Dialog'
import { useToast } from '../Toast/useToast'
import { ImagePreview } from '../DiaryEditor/ImagePreview'
import { resolveChatAttachmentSrc } from '../ChatBubble/chat-bubble.utils'
import {
  appendLocalImageRetryParam,
  isDiaryAttachmentRelativeSrc,
  localProtocolSrcToFilePath,
  resolveDesktopDiaryAttachmentUrl
} from '../../shared/diary-codemirror/utils/diary-attachment-url.util'
import { Copy, FolderOpen, Trash2 } from 'lucide-react'

export interface MarkdownRendererProps {
  content: string
  isStreaming?: boolean
  basePath?: string
  /** 同步或磁盘附件到达后递增，通知此前加载失败的本地图片原地重试 */
  imageRefreshRevision?: number
  /** 纯文本模式：跳过 remarkCjkFriendly，避免在 CJK/ASCII 之间插入空格 */
  plainText?: boolean
  /** 是否显示围栏代码块的复制按钮（卡片预览等只读场景可关闭） */
  showCodeCopy?: boolean
  /** 是否启用点击图片弹出大图预览器（默认 true；卡片摘要等预览态传 false 让点击穿透给外层容器） */
  enableImagePreview?: boolean
}

function remarkBrToBreak() {
  return (tree: any) => {
    const walk = (node: any) => {
      // Find embedded HTML matching <br> and turn them into native remark 'break' nodes
      if (node.type === 'html' && /<br\s*\/?>/i.test(node.value)) {
        node.type = 'break'
        delete node.value
      }
      if (node.children && Array.isArray(node.children)) {
        node.children.forEach(walk)
      }
    }
    walk(tree)
  }
}

const REMARK_PLUGINS = [remarkBrToBreak, remarkGfm, remarkMath]
const REHYPE_PLUGINS = [rehypeHighlight, rehypeKatex]

// 预处理内容中的图片宽度语法，将 ![alt](src | width) 转换为 ![alt](src?width=width) 以确保 ReactMarkdown 能正确解析为 img 节点
const preprocessContent = (text: string): string => {
  return text.indexOf('|') === -1
    ? text
    : text.replace(/!\[([^\]]*)\]\(([^ |)]+)\s*\|\s*(\d+)\)/g, '![$1]($2?width=$3)')
}

function resolveAttachmentWithBase(src: string | undefined, basePath: string | undefined) {
  if (src && basePath && isDiaryAttachmentRelativeSrc(src)) {
    return resolveDesktopDiaryAttachmentUrl(src, basePath)
  }
  return src
}

// 解析图片 src 中的宽度语法：src|475 或 src "475" 或 src?width=475
function parseImgWidth(rawSrc?: string): { src: string; width?: number } {
  if (!rawSrc) return { src: '' }
  const urlMatch = rawSrc.match(/^(.+?)\?(?:.+&)?width=(\d+)(?:&.*)?$/)
  if (urlMatch) {
    return { src: urlMatch[1]!, width: parseInt(urlMatch[2]!, 10) }
  }
  const decoded = rawSrc.replace(/%7C/gi, '|')
  let m = decoded.match(/^(.+?)\s*\|\s*(\d+)$/)
  if (m) return { src: (m[1] ?? '').trim(), width: parseInt(m[2]!, 10) }
  m = decoded.match(/^(.+?)\s+"(\d+)"$/)
  if (m) return { src: (m[1] ?? '').trim(), width: parseInt(m[2]!, 10) }
  return { src: rawSrc }
}

interface MarkdownRuntimeContextValue {
  basePath?: string
  imageRefreshRevision?: number
  showCodeCopy: boolean
  enableImagePreview: boolean
  t: ReturnType<typeof useTranslation>['t']
  toast: ReturnType<typeof useToast>
  dialog: ReturnType<typeof useDialog>
}

const MarkdownRuntimeContext = React.createContext<MarkdownRuntimeContextValue | null>(null)

const MarkdownImg: NonNullable<Components['img']> = ({ node: _node, ...props }) => {
  const runtime = React.useContext(MarkdownRuntimeContext)
  const basePath = runtime?.basePath
  const enableImagePreview = runtime?.enableImagePreview ?? true
  const { src: cleanSrc, width } = parseImgWidth(props.src)
  const pendingDiaryBasePath = Boolean(
    cleanSrc && isDiaryAttachmentRelativeSrc(cleanSrc) && !basePath?.trim()
  )
  const resolvedSrc = pendingDiaryBasePath
    ? undefined
    : resolveAttachmentWithBase(cleanSrc, basePath)
  const baseImgSrc = pendingDiaryBasePath ? undefined : resolveChatAttachmentSrc(resolvedSrc)
  const [failedSrc, setFailedSrc] = React.useState<string | null>(null)
  const [retryEpoch, setRetryEpoch] = React.useState(0)
  const prevRefreshRevRef = React.useRef(runtime?.imageRefreshRevision)

  React.useEffect(() => {
    setFailedSrc(null)
    setRetryEpoch(0)
  }, [baseImgSrc])

  React.useEffect(() => {
    const rev = runtime?.imageRefreshRevision
    if (rev === prevRefreshRevRef.current) return
    prevRefreshRevRef.current = rev
    if (baseImgSrc && failedSrc === baseImgSrc) {
      setFailedSrc(null)
      setRetryEpoch((n) => n + 1)
    }
  }, [runtime?.imageRefreshRevision, baseImgSrc, failedSrc])

  const imgSrc = baseImgSrc ? appendLocalImageRetryParam(baseImgSrc, retryEpoch) : baseImgSrc
  const handleImgLoad = React.useCallback(() => {
    setFailedSrc(null)
  }, [])
  const handleImgError = React.useCallback(() => {
    if (baseImgSrc) setFailedSrc(baseImgSrc)
  }, [baseImgSrc])

  const imgStyle: React.CSSProperties = {
    maxWidth: '100%',
    width: width || undefined,
    borderRadius: '8px'
  }

  if (pendingDiaryBasePath || !imgSrc) {
    return <span data-pending-diary-attachment="" aria-hidden="true" />
  }

  if (!enableImagePreview) {
    return (
      <img
        src={imgSrc}
        alt={props.alt ?? ''}
        title={props.title}
        className={styles.previewPassthroughImg}
        style={imgStyle}
        onLoad={handleImgLoad}
        onError={handleImgError}
        draggable={false}
      />
    )
  }

  const isLocal = Boolean(cleanSrc && basePath && isDiaryAttachmentRelativeSrc(cleanSrc))

  const renderImg = () => (
    <ImagePreview
      src={imgSrc}
      copySource={baseImgSrc}
      alt={props.alt}
      style={imgStyle}
      onImageLoad={handleImgLoad}
      onImageError={handleImgError}
    />
  )

  if (isLocal && runtime) {
    const { t, toast, dialog } = runtime
    const absolutePath = localProtocolSrcToFilePath(resolvedSrc ?? '')

    const menuItems: ContextMenuItem[] = [
      {
        label: t('markdown.copy_image', '复制图片'),
        icon: <Copy size={14} />,
        onClick: async () => {
          try {
            const res = await (window as any).api?.diary?.copyAttachment(absolutePath)
            if (res?.success) {
              toast.showSuccess(t('markdown.copy_image_success', '图片已复制到剪贴板'))
            } else {
              toast.showError(res?.error || t('markdown.copy_image_failed', '复制失败'))
            }
          } catch (err: any) {
            toast.showError(err.message)
          }
        }
      },
      {
        label: t('markdown.open_folder', '打开所在文件夹'),
        icon: <FolderOpen size={14} />,
        onClick: async () => {
          try {
            await (window as any).api?.diary?.openAttachmentFolder(absolutePath)
          } catch (err: any) {
            toast.showError(err.message)
          }
        }
      },
      {
        divider: true,
        label: '',
        onClick: () => {}
      },
      {
        label: t('markdown.delete_attachment', '删除附件'),
        icon: <Trash2 size={14} style={{ color: 'var(--color-error)' }} />,
        onClick: async () => {
          const confirmed = await dialog.confirm(
            t(
              'markdown.delete_attachment_confirm',
              '确定要删除此附件图片吗？该操作不可逆，且正文 Markdown 引用不会被清除。'
            )
          )
          if (!confirmed) return

          try {
            const res = await (window as any).api?.diary?.deleteAttachment(absolutePath)
            if (res?.success) {
              toast.showSuccess(
                t(
                  'markdown.delete_attachment_success',
                  '附件物理文件已成功删除。若要清理正文占位，请编辑日记移除 Markdown 引用。'
                )
              )
            } else {
              toast.showError(res?.error || t('markdown.delete_attachment_failed', '删除失败'))
            }
          } catch (err: any) {
            toast.showError(err.message)
          }
        }
      }
    ]

    return <ContextMenu items={menuItems}>{renderImg()}</ContextMenu>
  }

  return renderImg()
}

const MarkdownVideo: NonNullable<Components['video']> = ({ node: _node, ...props }) => {
  const runtime = React.useContext(MarkdownRuntimeContext)
  return (
    <video
      {...props}
      src={resolveAttachmentWithBase(props.src, runtime?.basePath)}
      style={{ maxWidth: '100%', borderRadius: '8px' }}
      controls
    />
  )
}

const MarkdownAudio: NonNullable<Components['audio']> = ({ node: _node, ...props }) => {
  const runtime = React.useContext(MarkdownRuntimeContext)
  return (
    <audio
      {...props}
      src={resolveAttachmentWithBase(props.src, runtime?.basePath)}
      style={{ width: '100%' }}
      controls
    />
  )
}

const MarkdownPre: NonNullable<Components['pre']> = ({
  node: _node,
  className,
  children,
  ...props
}: any) => {
  const runtime = React.useContext(MarkdownRuntimeContext)
  const codeClassName = React.isValidElement(children)
    ? ((children.props as { className?: string }).className ?? '')
    : ''
  const match = /language-(\w+)/.exec(codeClassName)
  return (
    <pre className={[styles.codeWrapper, className].filter(Boolean).join(' ')} {...props}>
      <div className={styles.codeHeader}>
        {match?.[1] ? <span>{match[1]}</span> : null}
        {runtime?.showCodeCopy ? (
          <button
            type="button"
            onClick={(event) => {
              const code = event.currentTarget.closest('pre')?.querySelector('code')
              void navigator.clipboard.writeText(code?.textContent ?? '')
            }}
          >
            {runtime.t('markdown.copy', '复制')}
          </button>
        ) : null}
      </div>
      {children}
    </pre>
  )
}

const MARKDOWN_COMPONENTS: Components = {
  ul: ({ node: _node, ...props }) => <ul className={styles.list} {...props} />,
  ol: ({ node: _node, ...props }) => <ol className={styles.list} {...props} />,
  li: ({ node: _node, ...props }) => <li className={styles.listItem} {...props} />,
  p: ({ node: _node, ...props }) => <p className={styles.paragraph} {...props} />,
  hr: () => <hr className={styles.hr} />,
  em: ({ node: _node, ...props }) => <em className={styles.italicAnnotation} {...props} />,
  a: ({ node: _node, ...props }) => (
    <a className={styles.link} target="_blank" rel="noopener noreferrer" {...props} />
  ),
  img: MarkdownImg,
  video: MarkdownVideo,
  audio: MarkdownAudio,
  pre: MarkdownPre,
  code({ node: _node, className, children, ...props }: any) {
    return (
      <code className={[styles.inlineCode, className].filter(Boolean).join(' ')} {...props}>
        {children}
      </code>
    )
  },
  table({ children }) {
    return (
      <div className={styles.tableWrap}>
        <table>{children}</table>
      </div>
    )
  },
  blockquote: ({ node: _node, ...props }) => <blockquote className={styles.blockquote} {...props} />
}

export const MarkdownRenderer: React.FC<MarkdownRendererProps> = React.memo(
  function MarkdownRenderer({
    content,
    isStreaming = false,
    basePath,
    imageRefreshRevision,
    plainText: _plainText = false,
    showCodeCopy = true,
    enableImagePreview = true
  }) {
    const { t } = useTranslation()
    const toast = useToast()
    const dialog = useDialog()

    const processedContent = React.useMemo(() => {
      const normalized = preprocessContent(content)
      return isStreaming ? `${normalized} ▍` : normalized
    }, [content, isStreaming])

    const runtimeValue = React.useMemo<MarkdownRuntimeContextValue>(
      () => ({
        basePath,
        imageRefreshRevision,
        showCodeCopy,
        enableImagePreview,
        t,
        toast,
        dialog
      }),
      [basePath, imageRefreshRevision, showCodeCopy, enableImagePreview, t, toast, dialog]
    )

    return (
      <MarkdownRuntimeContext.Provider value={runtimeValue}>
        <div className={`${styles.markdownContainer} ${isStreaming ? styles.streaming : ''}`}>
          <ReactMarkdown
            remarkPlugins={REMARK_PLUGINS}
            rehypePlugins={REHYPE_PLUGINS}
            components={MARKDOWN_COMPONENTS}
          >
            {processedContent}
          </ReactMarkdown>
        </div>
      </MarkdownRuntimeContext.Provider>
    )
  }
)

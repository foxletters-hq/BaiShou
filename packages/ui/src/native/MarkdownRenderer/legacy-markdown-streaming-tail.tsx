import React from 'react'
import { Platform, Text, View } from 'react-native'
import { StreamingAnimatedText } from './StreamingAnimatedText'

export interface MarkdownAstNodeLike {
  key?: string
  type?: string
  index?: number
  content?: string
  markup?: string
  attributes?: { start?: number; href?: string }
  children?: MarkdownAstNodeLike[]
}

interface NodeTailFadeInfo {
  fadeStartInNode: number
  distFromTipAtEnd: number
}

const rootTailFadeCache = new WeakMap<
  object,
  { tailFadeChars: number; nodes: WeakMap<object, NodeTailFadeInfo> }
>()

/**
 * 为 react-native-markdown-display AST 节点生成稳定的位置 key，
 * 避免上游默认 `rnmr_${uuid++}` 导致流式每一帧卸载重建整棵组件树。
 */
export function getStableAstNodeKey(
  node: MarkdownAstNodeLike,
  parentNodes?: MarkdownAstNodeLike[]
): string {
  const type = node.type ?? 'node'
  const selfIdx = typeof node.index === 'number' ? node.index : 0
  if (!parentNodes || parentNodes.length <= 1) return `md_${selfIdx}_${type}`
  let path = 'md'
  for (let i = parentNodes.length - 2; i >= 0; i--) {
    const p = parentNodes[i]
    path += `_${typeof p?.index === 'number' ? p.index : 0}`
  }
  return `${path}_${selfIdx}_${type}`
}

function buildRootTailFadeMap(
  root: MarkdownAstNodeLike,
  tailFadeChars: number
): WeakMap<object, NodeTailFadeInfo> {
  const map = new WeakMap<object, NodeTailFadeInfo>()
  let remaining = tailFadeChars

  const walkReverse = (node: MarkdownAstNodeLike) => {
    if (remaining <= 0 || !node) return
    const children = node.children
    if (Array.isArray(children) && children.length > 0) {
      for (let i = children.length - 1; i >= 0; i--) {
        walkReverse(children[i]!)
        if (remaining <= 0) return
      }
    }
    if (
      (node.type === 'text' || node.type === 'code_inline') &&
      typeof node.content === 'string' &&
      node.content.length > 0
    ) {
      const len = node.content.length
      const take = Math.min(len, remaining)
      map.set(node, {
        fadeStartInNode: len - take,
        distFromTipAtEnd: tailFadeChars - remaining
      })
      remaining -= take
    }
  }

  walkReverse(root)
  return map
}

function getNodeTailFadeInfo(
  node: MarkdownAstNodeLike,
  parentNodes: MarkdownAstNodeLike[] | undefined,
  tailFadeChars: number
): NodeTailFadeInfo | null {
  if (tailFadeChars <= 0) return null
  const root = parentNodes && parentNodes.length > 0 ? parentNodes[parentNodes.length - 1] : node
  if (!root || typeof root !== 'object') return null

  let cached = rootTailFadeCache.get(root)
  if (!cached || cached.tailFadeChars !== tailFadeChars) {
    cached = { tailFadeChars, nodes: buildRootTailFadeMap(root, tailFadeChars) }
    rootTailFadeCache.set(root, cached)
  }
  return cached.nodes.get(node) ?? null
}

function trimTrailingNewline(content: string | undefined): string {
  if (!content) return ''
  return content.endsWith('\n') ? content.slice(0, -1) : content
}

const BULLET_CHAR = Platform.select({ android: '\u2022', ios: '\u00B7', default: '\u2022' })

function areChildrenIdentical(prev: readonly unknown[], next: unknown): boolean {
  if (!Array.isArray(next)) return prev.length === 1 && prev[0] === next
  if (prev.length !== next.length) return false
  for (let i = 0; i < prev.length; i++) {
    if (prev[i] !== next[i]) return false
  }
  return true
}

export interface StreamingElementMemoizer {
  memoizeContainer: (
    stableKey: string,
    children: React.ReactNode,
    styleRef: unknown,
    extraKey: unknown,
    factory: () => React.ReactElement
  ) => React.ReactElement
}

export function createStreamingElementMemoizer(): StreamingElementMemoizer {
  const containerCache = new Map<
    string,
    { children: unknown[]; styleRef: unknown; extraKey: unknown; element: React.ReactElement }
  >()

  return {
    memoizeContainer(stableKey, children, styleRef, extraKey, factory) {
      const hit = containerCache.get(stableKey)
      if (
        hit &&
        hit.styleRef === styleRef &&
        hit.extraKey === extraKey &&
        areChildrenIdentical(hit.children, children)
      ) {
        return hit.element
      }
      const element = factory()
      containerCache.set(stableKey, {
        children: Array.isArray(children) ? children.slice() : [children],
        styleRef,
        extraKey,
        element
      })
      return element
    }
  }
}

export type StreamingLeafCache = Map<
  string,
  { content: string; styleRef: unknown; inheritedColor: unknown; element: React.ReactElement }
>

export function buildStreamingMarkdownRules(options: {
  tailFadeCharsRef: { current: number }
  defaultTextColor: string
  selectable?: boolean
  memoizer?: StreamingElementMemoizer
  leafCache?: StreamingLeafCache
  revision?: number
}) {
  const {
    tailFadeCharsRef,
    defaultTextColor,
    selectable,
    memoizer = createStreamingElementMemoizer(),
    leafCache = new Map()
  } = options

  const getOrCreateLeaf = (
    stableKey: string,
    content: string,
    styleRef: unknown,
    inheritedColor: unknown,
    factory: () => React.ReactElement
  ) => {
    const hit = leafCache.get(stableKey)
    if (
      hit &&
      hit.content === content &&
      hit.styleRef === styleRef &&
      hit.inheritedColor === inheritedColor
    ) {
      return hit.element
    }
    const element = factory()
    leafCache.set(stableKey, { content, styleRef, inheritedColor, element })
    return element
  }

  const makeViewRule =
    (styleKey: string) =>
    (
      node: MarkdownAstNodeLike,
      children: React.ReactNode,
      parentNodes: MarkdownAstNodeLike[],
      styles: Record<string, object | undefined>
    ) => {
      const stableKey = getStableAstNodeKey(node, parentNodes)
      const styleObj = styles[styleKey]
      return memoizer.memoizeContainer(stableKey, children, styleObj, styleKey, () => (
        <View key={stableKey} style={styleObj}>
          {children}
        </View>
      ))
    }

  const makeTextRule =
    (styleKey: string) =>
    (
      node: MarkdownAstNodeLike,
      children: React.ReactNode,
      parentNodes: MarkdownAstNodeLike[],
      styles: Record<string, object | undefined>
    ) => {
      const stableKey = getStableAstNodeKey(node, parentNodes)
      const styleObj = styles[styleKey]
      return memoizer.memoizeContainer(stableKey, children, styleObj, styleKey, () => (
        <Text key={stableKey} style={styleObj}>
          {children}
        </Text>
      ))
    }

  const makeCodeRule =
    (styleKey: string, trimNewline: boolean) =>
    (
      node: MarkdownAstNodeLike,
      _children: React.ReactNode,
      parentNodes: MarkdownAstNodeLike[],
      styles: Record<string, object | undefined>,
      inheritedStyles: { color?: string } = {}
    ) => {
      const stableKey = getStableAstNodeKey(node, parentNodes)
      const content = trimNewline ? trimTrailingNewline(node.content) : (node.content ?? '')
      return getOrCreateLeaf(stableKey, content, styles[styleKey], inheritedStyles.color, () => (
        <Text key={stableKey} style={[inheritedStyles, styles[styleKey]]}>
          {content}
        </Text>
      ))
    }

  const makeBreakRule =
    (styleKey: string) =>
    (
      node: MarkdownAstNodeLike,
      _children: React.ReactNode,
      parentNodes: MarkdownAstNodeLike[],
      styles: Record<string, object | undefined>
    ) => {
      const stableKey = getStableAstNodeKey(node, parentNodes)
      return getOrCreateLeaf(stableKey, '\n', styles[styleKey], null, () => (
        <Text key={stableKey} style={styles[styleKey]}>
          {'\n'}
        </Text>
      ))
    }

  return {
    heading1: makeViewRule('_VIEW_SAFE_heading1'),
    heading2: makeViewRule('_VIEW_SAFE_heading2'),
    heading3: makeViewRule('_VIEW_SAFE_heading3'),
    heading4: makeViewRule('_VIEW_SAFE_heading4'),
    heading5: makeViewRule('_VIEW_SAFE_heading5'),
    heading6: makeViewRule('_VIEW_SAFE_heading6'),
    hr: (
      node: MarkdownAstNodeLike,
      _children: React.ReactNode,
      parentNodes: MarkdownAstNodeLike[],
      styles: Record<string, object | undefined>
    ) => {
      const stableKey = getStableAstNodeKey(node, parentNodes)
      return getOrCreateLeaf(stableKey, 'hr', styles._VIEW_SAFE_hr, null, () => (
        <View key={stableKey} style={styles._VIEW_SAFE_hr} />
      ))
    },
    strong: makeTextRule('strong'),
    em: makeTextRule('em'),
    s: makeTextRule('s'),
    bullet_list: makeViewRule('_VIEW_SAFE_bullet_list'),
    ordered_list: makeViewRule('_VIEW_SAFE_ordered_list'),
    list_item: (
      node: MarkdownAstNodeLike,
      children: React.ReactNode,
      parentNodes: MarkdownAstNodeLike[],
      styles: Record<string, object | undefined>,
      inheritedStyles: { color?: string } = {}
    ) => {
      const stableKey = getStableAstNodeKey(node, parentNodes)
      const orderedListIndex = parentNodes.findIndex((el) => el.type === 'ordered_list')
      const bulletListIndex = parentNodes.findIndex((el) => el.type === 'bullet_list')
      const isBullet =
        bulletListIndex !== -1 && (orderedListIndex === -1 || bulletListIndex < orderedListIndex)

      if (isBullet) {
        return memoizer.memoizeContainer(
          stableKey,
          children,
          styles._VIEW_SAFE_list_item,
          inheritedStyles.color ?? 'bullet',
          () => (
            <View key={stableKey} style={styles._VIEW_SAFE_list_item}>
              <Text style={[inheritedStyles, styles.bullet_list_icon]} accessible={false}>
                {BULLET_CHAR}
              </Text>
              <View style={styles._VIEW_SAFE_bullet_list_content}>{children}</View>
            </View>
          )
        )
      }

      if (orderedListIndex !== -1) {
        const orderedList = parentNodes[orderedListIndex]
        const listItemNumber =
          orderedList?.attributes?.start != null
            ? orderedList.attributes.start + (node.index ?? 0)
            : (node.index ?? 0) + 1
        return memoizer.memoizeContainer(
          stableKey,
          children,
          styles._VIEW_SAFE_list_item,
          `${listItemNumber}:${node.markup ?? ''}`,
          () => (
            <View key={stableKey} style={styles._VIEW_SAFE_list_item}>
              <Text style={[inheritedStyles, styles.ordered_list_icon]}>
                {listItemNumber}
                {node.markup}
              </Text>
              <View style={styles._VIEW_SAFE_ordered_list_content}>{children}</View>
            </View>
          )
        )
      }

      return memoizer.memoizeContainer(
        stableKey,
        children,
        styles._VIEW_SAFE_list_item,
        'plain',
        () => (
          <View key={stableKey} style={styles._VIEW_SAFE_list_item}>
            {children}
          </View>
        )
      )
    },
    code_inline: makeCodeRule('code_inline', false),
    code_block: makeCodeRule('code_block', true),
    fence: makeCodeRule('fence', true),
    table: makeViewRule('_VIEW_SAFE_table'),
    thead: makeViewRule('_VIEW_SAFE_thead'),
    tbody: makeViewRule('_VIEW_SAFE_tbody'),
    th: makeViewRule('_VIEW_SAFE_th'),
    tr: makeViewRule('_VIEW_SAFE_tr'),
    td: makeViewRule('_VIEW_SAFE_td'),
    hardbreak: makeBreakRule('hardbreak'),
    softbreak: makeBreakRule('softbreak'),
    body: (
      _node: MarkdownAstNodeLike,
      children: React.ReactNode,
      _parentNodes: MarkdownAstNodeLike[],
      styles: { _VIEW_SAFE_body?: object }
    ) => (
      <View key="md_body" style={styles._VIEW_SAFE_body}>
        {children}
      </View>
    ),
    textgroup: (
      node: MarkdownAstNodeLike,
      children: React.ReactNode,
      parentNodes: MarkdownAstNodeLike[],
      styles: { textgroup?: object }
    ) => {
      const stableKey = getStableAstNodeKey(node, parentNodes)
      return memoizer.memoizeContainer(
        stableKey,
        children,
        styles.textgroup,
        selectable === true ? 'tg:1' : selectable === false ? 'tg:0' : 'tg',
        () => (
          <Text key={stableKey} style={styles.textgroup} selectable={selectable}>
            {children}
          </Text>
        )
      )
    },
    text: (
      node: MarkdownAstNodeLike,
      _children: unknown,
      parentNodes: MarkdownAstNodeLike[],
      styles: { text?: { color?: string } },
      inheritedStyles: { color?: string } = {}
    ) => {
      const stableKey = getStableAstNodeKey(node, parentNodes)
      const content = node.content ?? ''
      const tailFadeChars = tailFadeCharsRef.current
      const fadeInfo =
        tailFadeChars > 0 ? getNodeTailFadeInfo(node, parentNodes, tailFadeChars) : null
      const baseColor = inheritedStyles.color ?? styles.text?.color ?? defaultTextColor

      if (!fadeInfo) {
        return getOrCreateLeaf(stableKey, content, styles.text, inheritedStyles.color, () => (
          <StreamingAnimatedText
            key={stableKey}
            content={content}
            fadeStartInNode={null}
            baseColor={baseColor}
            inheritedStyles={inheritedStyles}
            baseTextStyle={styles.text}
          />
        ))
      }

      leafCache.delete(stableKey)
      return (
        <StreamingAnimatedText
          key={stableKey}
          content={content}
          fadeStartInNode={fadeInfo.fadeStartInNode}
          baseColor={baseColor}
          inheritedStyles={inheritedStyles}
          baseTextStyle={styles.text}
        />
      )
    }
  }
}

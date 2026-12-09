export interface GraphForceNode {
  id: string
  name: string
  nodeType: string
  discriminator?: string
  mentionCount?: number
  reviewStatus?: string
}

export interface GraphForceEdge {
  id: string
  fromId: string
  toId: string
  edgeType: string
  reviewStatus?: string
}

export interface GraphWebViewThemePalette {
  background: string
  label: string
  labelSecondary: string
  textHalo: string
  pillBg: string
  pillBorder: string
  hint: string
  edge: string
  edgePending: string
  edgeHighlight: string
  highlight: string
  nodeFallback: string
}

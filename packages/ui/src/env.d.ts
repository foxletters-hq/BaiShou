/**
 * `@baishou/ui` 跨包构建期的样式表与静态媒体资源模块类型声明。
 * 供桌面端 Vite 渲染层及共享组件在 TypeScript 编译阶段解析非代码资源导入。
 */

/** 局部作用域 CSS Modules 样式映射表 */
declare module '*.module.css' {
  const styleClassMap: Readonly<Record<string, string>>
  export default styleClassMap
}

/** 全局样式表副作用导入声明 */
declare module '*.css' {
  const stylesheetHref: string
  export default stylesheetHref
}

/** 矢量图标资源导入声明（兼容 URL 字符串与内联组件产物） */
declare module '*.svg' {
  const svgAsset: any
  export default svgAsset
}

/** 打包器显式资源路径查询后缀声明 */
declare module '*?url' {
  const resolvedAssetUrl: string
  export default resolvedAssetUrl
}

declare module '*?asset' {
  const bundledAssetPath: string
  export default bundledAssetPath
}

/** 位图与动图静态资源 URL 导入声明 */
declare module '*.png' {
  const pngAssetUrl: string
  export default pngAssetUrl
}

declare module '*.jpg' {
  const jpgAssetUrl: string
  export default jpgAssetUrl
}

declare module '*.jpeg' {
  const jpegAssetUrl: string
  export default jpegAssetUrl
}

declare module '*.webp' {
  const webpAssetUrl: string
  export default webpAssetUrl
}

declare module '*.gif' {
  const gifAssetUrl: string
  export default gifAssetUrl
}

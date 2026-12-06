/**
 * 白守（BaiShou）隐私防泄露扫描规则字典与纯判定辅助函数（零外部依赖，跨平台）。
 */

const toSet = (csv) => new Set(csv.split(','))

export const SKIP_CONTENT_PATHS = toSet(
  'pnpm-lock.yaml,website/pnpm-lock.yaml,package-lock.json,yarn.lock'
)
export const SKIP_CONTENT_PREFIXES = [
  'apps/desktop/inno-languages/',
  // 上游未修改的 SQLite / sqlite-vec 第三方 C 源码头文件（含官方 URI 文档示例注释）
  'apps/mobile/native/sqlite-vec/third_party/',
  // 官网引用的第三方开源着色器与构建脚本库（如 raindrop-fx）
  'website/public/vendor/'
]

// 公开官方联系邮箱的 SHA-256 前 16 位指纹（不以明文硬编码，避免漏报其他真实个人邮箱）
export const ALLOWED_PUBLIC_CONTACT_EMAIL_HASHES = toSet('b46cd705dfb52ee0')

export const SAFE_PLACEHOLDER_EMAIL_LOCAL_RE =
  /^(?:demo|user|test|alice|bob|charlie|other|example|foo|bar|someone|name|your|your-?email|noreply|no-reply|admin|dev|a|b|x)\d*$/

export const SAFE_PATH_USERNAMES = toSet(
  [
    'alice,bob,charlie,user,username,yourname,your-name,you,demo,test,tester,admin',
    'runner,runneradmin,ubuntu,node,vscode,dev,developer,example,shared,guest,me,name,xxx,x,a,public,default',
    'app,appuser,nonroot,work,worker,ci,builder,build,docker,www,www-data,nginx,postgres,redis,mysql',
    'root,nobody,daemon,git,actions,administrator,defaultuser0'
  ].join(',')
)

export const SAFE_EMAIL_DOMAINS = toSet(
  [
    'example.com,example.org,example.net',
    'baishou.app,baishou.dev,baishou.test,baishou.local,baishou.cloud',
    'foxletters.com,mail.foxletters.com,foxletters.cn',
    'users.noreply.github.com,noreply.github.com,localhost.localdomain'
  ].join(',')
)

export const PERSONAL_EMAIL_PROVIDERS = toSet(
  [
    'qq.com,vip.qq.com,foxmail.com,163.com,vip.163.com,126.com,vip.126.com,188.com,yeah.net',
    '139.com,189.cn,sina.com,vip.sina.com,sina.cn,sohu.com,aliyun.com',
    'gmail.com,googlemail.com,outlook.com,hotmail.com,live.com,msn.com',
    'icloud.com,me.com,mac.com,yahoo.com,proton.me,protonmail.com'
  ].join(',')
)

export const NON_EMAIL_FILE_TLDS = toSet(
  [
    'patch,js,mjs,cjs,ts,mts,cts,tsx,jsx,json,yaml,yml,md,css,scss,less,html,xml,svg',
    'png,jpg,jpeg,gif,webp,ico,lock,txt,log,map,sh,ps1,kt,java,py,go,rs',
    'service,socket,timer,target,mount,path,scope,slice',
    'vue,svelte,astro,proto,sql,graphql,gql,prisma,toml,ini,conf,cfg,bak,tmp'
  ].join(',')
)

export const GIT_HOST_DOMAINS = toSet('github.com,gitlab.com,gitee.com,bitbucket.org')

export const ALLOWED_PUBLIC_DNS_IPV4 = toSet(
  '8.8.8.8,8.8.4.4,1.1.1.1,1.0.0.1,9.9.9.9,208.67.222.222,223.5.5.5,223.6.6.6,119.29.29.29,114.114.114.114,180.76.76.76'
)

export const ALLOWED_WELL_KNOWN_PRIVATE_IPV4 = toSet(
  '10.0.2.2,10.0.2.15,10.0.3.2,192.168.1.1,192.168.0.1'
)

export const DUMMY_CN_PHONES = toSet(
  '13800138000,13800000000,13900000000,13000000000,13812345678,13912345678,18888888888,19999999999'
)

export const ALLOW_MARKER = 'privacy-allow:'

const UA_VERSION_PREFIX_RE =
  /(?:^|[\s(,;])(?:Chrome|Chromium|Edg|Edge|Firefox|Safari|Version|WebKit|Electron|Gecko|OPR|Android|iOS|Windows|App|Release|Build)\/$/i
const VERSION_ASSIGN_PREFIX_RE =
  /(?:\b(?:version|ver|semver|release|appversion|fileversion|productversion|versioninfoversion)\s*(?:[:=]\s*|\s+)|(?:版本号|版本)\s*[:：=]?\s*)["'「『]?$/i
const VERSION_COMPARE_PREFIX_RE =
  /(?:[~^>=<]+\s*|\b(?:v|ver|sdk|api|os|win|nt|net|dotnet|kernel|build|rev|patch|abi)\s*[:=/\s-]*)$/i
const NET_ENDPOINT_PREFIX_RE =
  /(?::\/\/|@|\b(?:ip|host|addr|address|server|endpoint|dns|proxy)\s*[:=]\s*["']?)$/i

/**
 * 判断邮箱域名是否属于安全测试/官方自有域名。
 * @param {string} domain
 * @returns {boolean}
 */
export function isSafeEmailDomain(domain) {
  const d = domain.toLowerCase()
  if (SAFE_EMAIL_DOMAINS.has(d)) return true
  return ['.example', '.example.com', '.test', '.invalid', '.local'].some((sfx) => d.endsWith(sfx))
}

/**
 * 判断邮箱域名是否属于个人/消费级/高校邮箱（命中时作为 error 硬阻断）。
 * @param {string} domain
 * @returns {boolean}
 */
export function isPersonalOrEduEmailDomain(domain) {
  const d = domain.toLowerCase()
  if (PERSONAL_EMAIL_PROVIDERS.has(d)) return true
  return [
    '.edu.cn',
    '.ac.cn',
    '.edu',
    '.qq.com',
    '.163.com',
    '.126.com',
    '.sina.com',
    '.gmail.com',
    '.outlook.com'
  ].some((sfx) => d.endsWith(sfx))
}

/**
 * 分类疑似 IPv4 文本：纯误报/标准保留网段返回 null，其余返回 'private-ipv4' | 'public-ipv4'。
 * @param {string} ip
 * @param {string} line
 * @param {number} matchIdx
 * @returns {'private-ipv4' | 'public-ipv4' | null}
 */
export function classifyIpv4Leak(ip, line, matchIdx) {
  const before = line.slice(0, matchIdx)
  const after = line.slice(matchIdx + ip.length)
  if (UA_VERSION_PREFIX_RE.test(before) || VERSION_ASSIGN_PREFIX_RE.test(before)) return null
  if (/^(?:-[A-Za-z0-9]|\+[A-Za-z0-9])/.test(after)) return null

  const parts = ip.split('.').map(Number)
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null
  const [a, b, c, d] = parts

  // 回环 127.0.0.0/8、未指定/0 段、广播与子网掩码 255.x.x.x
  if (a === 127 || a === 0 || a === 255) return null
  // 链路本地 / 云元数据 169.254.0.0/16
  if (a === 169 && b === 254) return null
  // CGNAT / Tailscale 100.64.0.0/10
  if (a === 100 && b >= 64 && b <= 127) return null
  // RFC 2544 基准测试网段 198.18.0.0/15
  if (a === 198 && (b === 18 || b === 19)) return null
  // 组播网段 224.0.0.0/4 (224.x ~ 239.x，如 mDNS 224.0.0.251)
  if (a >= 224 && a <= 239) return null
  // RFC 5737 文档与测试网段
  if (
    (a === 192 && b === 0 && c === 2) ||
    (a === 198 && b === 51 && c === 100) ||
    (a === 203 && b === 0 && c === 113)
  ) {
    return null
  }
  // 国内外常用公共 DNS 与通用模拟器宿主机/默认网关白名单
  if (ALLOWED_PUBLIC_DNS_IPV4.has(ip) || ALLOWED_WELL_KNOWN_PRIVATE_IPV4.has(ip)) return null

  // 其他 RFC 1918 私网地址
  if (a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)) {
    return 'private-ipv4'
  }

  // 优化四段小数字版本号识别（如 1.5.18.0 / 2.1.0.3），避免无网络上下文的版本号被误判为公网 IP
  const hasNetPrefix = NET_ENDPOINT_PREFIX_RE.test(before)
  const hasNetSuffix = /^(?::\d{2,5}\b|\/)/.test(after)
  if (!hasNetPrefix && !hasNetSuffix) {
    if (VERSION_COMPARE_PREFIX_RE.test(before)) return null
    if (a >= 1 && a <= 9 && b <= 30 && c <= 99 && d <= 30 && (d === 0 || b <= 20)) {
      return null
    }
  }

  return 'public-ipv4'
}

/**
 * 识别明显属于测试合成假密钥的占位 Token。
 * @param {string} token
 * @returns {boolean}
 */
export function isSyntheticSecretToken(token) {
  const lower = token.toLowerCase()
  return (
    /(test|mock|demo|fake|sample|dummy|placeholder|example|xxxx|000000|123456|abcdef)/.test(
      lower
    ) || /^(.)\1{8,}$/.test(lower.slice(3))
  )
}

import { sleep } from './cdp-client.mjs'

/**
 * 渲染进程 DOM 辅助驱动工具：
 * 结合 Runtime.evaluate 定位可见控件坐标与 CDP Input.dispatchMouseEvent 真实派发虚拟点击，
 * 不抢占宿主机物理鼠标，同时完整触发 React 合成事件、焦点与悬停样式。
 */
export async function installDomHelpers(session) {
  await session.evaluate(`(() => {
    if (window.__bsE2e) return true;
    function isVisible(el) {
      if (!el || !(el instanceof Element)) return false;
      const style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) {
        return false;
      }
      const rect = el.getBoundingClientRect();
      return rect.width > 1 && rect.height > 1;
    }
    function centerOf(el) {
      el.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
      const r = el.getBoundingClientRect();
      const x = r.left + r.width / 2;
      const y = r.top + r.height / 2;
      const hit = document.elementFromPoint(x, y);
      const occluded = Boolean(hit && hit !== el && !el.contains(hit) && !hit.contains(el));
      return {
        x,
        y,
        width: r.width,
        height: r.height,
        occluded,
        disabled: Boolean(el.disabled || el.getAttribute('aria-disabled') === 'true')
      };
    }
    function findClickableByText(text, options = {}) {
      const { selector = 'button, [role="button"], [role="tab"], [role="radio"], [role="menuitem"], a, span, div', exact = false, index = 0 } = options;
      const nodes = Array.from(document.querySelectorAll(selector)).filter(isVisible);
      const matches = nodes.filter((el) => {
        const t = (el.textContent || '').replace(/\\s+/g, ' ').trim();
        return exact ? t === text : t.includes(text);
      });
      // 优先选择可交互语义控件，同级下优先选择文本更短的最内层节点（绝不误点外层大容器 div）
      matches.sort((a, b) => {
        const score = (n) => (n.matches('button, [role="button"], [role="tab"], [role="radio"], [role="menuitem"], a') ? 0 : 1);
        const diff = score(a) - score(b);
        if (diff !== 0) return diff;
        return (a.textContent || '').length - (b.textContent || '').length;
      });
      return matches[index] || null;
    }
    function setReactInputValue(el, value) {
      if (!el) return false;
      el.focus();
      const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const desc = Object.getOwnPropertyDescriptor(proto, 'value');
      if (desc && desc.set) {
        desc.set.call(el, value);
      } else {
        el.value = value;
      }
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    }
    window.__bsE2e = { isVisible, centerOf, findClickableByText, setReactInputValue };
    return true;
  })()`)
}

export async function waitForCondition(session, predicateExpr, timeoutMs = 15_000, label = '条件') {
  const deadline = Date.now() + timeoutMs
  let lastVal = null
  while (Date.now() < deadline) {
    await installDomHelpers(session)
    lastVal = await session.evaluate(predicateExpr)
    if (lastVal) return lastVal
    await sleep(180)
  }
  const debugText = await session
    .evaluate(`({ hash: location.hash, text: (document.body?.innerText || '').slice(0, 400) })`)
    .catch(() => ({}))
  throw new Error(
    `等待 ${label} 超时 (${timeoutMs}ms)，当前页面状态: ${JSON.stringify({ lastVal, debugText })}`
  )
}

export async function clickByText(session, text, options = {}) {
  const { exact = false, selector, index = 0, timeoutMs = 12_000 } = options
  const optsJson = JSON.stringify({
    exact,
    ...(selector ? { selector } : {}),
    index
  })
  const box = await waitForCondition(
    session,
    `(() => {
      const el = window.__bsE2e.findClickableByText(${JSON.stringify(text)}, ${optsJson});
      if (!el) return null;
      const c = window.__bsE2e.centerOf(el);
      if (c.disabled) return null;
      if (c.occluded) el.click();
      return c;
    })()`,
    timeoutMs,
    `可点击元素「${text}」`
  )
  if (!box.occluded) {
    await session.dispatchMouseClick(box.x, box.y)
  }
  await session.pause()
  return box
}

export async function clickBySelector(session, cssSelector, options = {}) {
  const { index = 0, timeoutMs = 12_000 } = options
  const box = await waitForCondition(
    session,
    `(() => {
      const list = Array.from(document.querySelectorAll(${JSON.stringify(cssSelector)})).filter(window.__bsE2e.isVisible);
      const el = list[${Number(index)}];
      if (!el) return null;
      const c = window.__bsE2e.centerOf(el);
      if (c.disabled) return null;
      if (c.occluded) el.click();
      return c;
    })()`,
    timeoutMs,
    `选择器 ${cssSelector}`
  )
  if (!box.occluded) {
    await session.dispatchMouseClick(box.x, box.y)
  }
  await session.pause()
  return box
}

export async function fillInputByPlaceholder(
  session,
  placeholderSubstr,
  value,
  timeoutMs = 10_000
) {
  await waitForCondition(
    session,
    `(() => {
      const inputs = Array.from(document.querySelectorAll('input, textarea')).filter(window.__bsE2e.isVisible);
      const target = inputs.find((el) => (el.getAttribute('placeholder') || '').includes(${JSON.stringify(placeholderSubstr)}) || (el.getAttribute('aria-label') || '').includes(${JSON.stringify(placeholderSubstr)}));
      if (!target) return false;
      return window.__bsE2e.setReactInputValue(target, ${JSON.stringify(value)});
    })()`,
    timeoutMs,
    `输入框「${placeholderSubstr}」`
  )
  await session.pause(0.7)
}

export async function navigateHash(session, hashPath) {
  const normalized = hashPath.startsWith('#') ? hashPath : `#${hashPath}`
  await session.evaluate(
    `(() => { window.location.hash = ${JSON.stringify(normalized)}; return true; })()`
  )
  await session.pause()
}

export async function closeTopModal(session) {
  const closed = await session.evaluate(`(() => {
    const overlays = Array.from(document.querySelectorAll('.baishou-app-content-overlay')).filter(window.__bsE2e.isVisible);
    const top = overlays[overlays.length - 1];
    if (!top) return false;
    const btns = Array.from(top.querySelectorAll('button')).filter(window.__bsE2e.isVisible);
    const closeIcon = btns.find((b) => (b.getAttribute('aria-label') || '').includes('关闭') || (b.getAttribute('title') || '').includes('关闭'));
    if (closeIcon) {
      closeIcon.click();
      return true;
    }
    const textBtn = btns.find((b) => {
      const t = (b.textContent || '').trim();
      return t === '关闭' || t === '取消' || t === '知道了';
    });
    if (textBtn) {
      textBtn.click();
      return true;
    }
    top.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true }));
    return true;
  })()`)
  if (!closed) {
    await session.dispatchKey('Escape', 'Escape')
  }
  await session.pause(0.6)
}

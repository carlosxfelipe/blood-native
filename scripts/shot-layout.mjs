export function horizontalOverflow(root) {
  const issues = []
  for (const node of [root, ...root.querySelectorAll('.bn-view, .bn-text, .bn-screen')]) {
    if (!node.clientWidth || node.scrollWidth <= node.clientWidth + 1) continue
    const style = getComputedStyle(node)
    if (style.overflowX === 'auto' || style.overflowX === 'scroll') continue
    if (node !== root && style.overflowX !== 'visible') continue
    const label = node.id || node.getAttribute('aria-label') || node.classList[0]
    issues.push({ label, available: node.clientWidth, required: node.scrollWidth })
  }
  return issues
}

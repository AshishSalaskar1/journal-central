import { useMemo } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkBreaks from 'remark-breaks'
import remarkGfm from 'remark-gfm'
import { SKIP, visit } from 'unist-util-visit'

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

// Turns ==highlight== and search matches into <mark> elements.
function remarkMarks(q: string) {
  const parts = ['==([^=\\n]+?)==']
  if (q.trim()) parts.push(`(${escapeRe(q.trim())})`)
  const re = new RegExp(parts.join('|'), 'gi')
  return () => (tree: unknown) => {
    visit(tree as never, 'text', (node: { value: string }, index: number | undefined, parent: { children: unknown[] } | undefined) => {
      if (!parent || index === undefined) return
      const out: unknown[] = []
      let last = 0
      for (const m of node.value.matchAll(re)) {
        const at = m.index ?? 0
        if (at > last) out.push({ type: 'text', value: node.value.slice(last, at) })
        const hit = m[1] === undefined
        out.push({
          type: 'mark',
          data: { hName: 'mark', hProperties: hit ? { className: ['hit'] } : {} },
          children: [{ type: 'text', value: hit ? m[2] : m[1] }],
        })
        last = at + m[0].length
      }
      if (!out.length) return
      if (last < node.value.length) out.push({ type: 'text', value: node.value.slice(last) })
      parent.children.splice(index, 1, ...out)
      return [SKIP, index + out.length]
    })
  }
}

export default function Md({ text, q = '', className = '' }: { text: string; q?: string; className?: string }) {
  const plugins = useMemo(() => [remarkGfm, remarkBreaks, remarkMarks(q)], [q])
  return (
    <div className={`md ${className}`}>
      <ReactMarkdown remarkPlugins={plugins}>{text}</ReactMarkdown>
    </div>
  )
}

import React, { useMemo } from 'react';
import { Box, Chip, Link, Stack, Typography } from '@mui/material';
import { Language as WebIcon } from '@mui/icons-material';

/**
 * Shows the AI's markdown answers: headings, lists, tables, code, bold, links.
 * Everything becomes React elements (never raw HTML), so an answer cannot inject anything into the page.
 */

const INLINE = /(`[^`\n]+`)|(\*\*[^\n]+?\*\*)|\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s<>()]+[^\s<>().,;:!?'"])|(\*[^\s*](?:[^*\n]*[^\s*])?\*)/g;

const ExternalLink = ({ href, children }) => (
  <Link href={href} target="_blank" rel="noopener noreferrer" sx={{ wordBreak: 'break-word' }}>{children}</Link>
);

const inline = (text) => {
  const out = [];
  let last = 0;
  for (const m of String(text).matchAll(INLINE)) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const key = m.index;
    if (m[1]) {
      out.push(
        <Box key={key} component="code" sx={{ px: 0.5, borderRadius: 0.5, bgcolor: 'action.hover', fontFamily: 'monospace', fontSize: '0.9em' }}>
          {m[1].slice(1, -1)}
        </Box>
      );
    } else if (m[2]) out.push(<strong key={key}>{inline(m[2].slice(2, -2))}</strong>);
    else if (m[3]) out.push(<ExternalLink key={key} href={m[4]}>{m[3]}</ExternalLink>);
    else if (m[5]) out.push(<ExternalLink key={key} href={m[5]}>{m[5]}</ExternalLink>);
    else out.push(<em key={key}>{inline(m[6].slice(1, -1))}</em>);
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
};

const FENCE = /^\s*```/;
const HEADING = /^\s*(#{1,6})\s+(.+?)\s*#*$/;
const RULE = /^\s*([-*_])(?:\s*\1){2,}\s*$/;
const ITEM = /^(\s*)(?:[-*•]|(\d+)[.)])\s+(.*)$/;
const QUOTE = /^\s*>\s?(.*)$/;
const TABLE_LINE = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;

const cells = (line) => line.trim().replace(/^\|/, '').replace(/\|$/, '').split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'));
const isTable = (lines, i) => lines[i].includes('|') && (lines[i + 1] || '').includes('-')
  && (lines[i + 1] || '').includes('|') && TABLE_LINE.test(lines[i + 1]);

/** Markdown text → list of blocks */
export const parseBlocks = (text) => {
  const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n');
  const blocks = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i += 1; continue; }
    if (FENCE.test(line)) {
      const code = [];
      i += 1;
      while (i < lines.length && !FENCE.test(lines[i])) { code.push(lines[i]); i += 1; }
      i += 1;
      blocks.push({ type: 'code', text: code.join('\n') });
      continue;
    }
    const heading = line.match(HEADING);
    if (heading) { blocks.push({ type: 'heading', level: heading[1].length, text: heading[2] }); i += 1; continue; }
    if (RULE.test(line)) { blocks.push({ type: 'rule' }); i += 1; continue; }
    if (isTable(lines, i)) {
      const head = cells(line);
      const align = cells(lines[i + 1]).map((c) => (/^:.*:$/.test(c) ? 'center' : /:$/.test(c) ? 'right' : 'left'));
      const rows = [];
      i += 2;
      while (i < lines.length && lines[i].trim() && lines[i].includes('|')) { rows.push(cells(lines[i])); i += 1; }
      blocks.push({ type: 'table', head, align, rows });
      continue;
    }
    if (ITEM.test(line)) {
      // Each line keeps its own marker and indent: numbering stays right even around sub-lists
      const items = [];
      while (i < lines.length) {
        const m = lines[i].match(ITEM);
        if (m && !RULE.test(lines[i])) {
          items.push({ depth: Math.min(Math.floor(m[1].replace(/\t/g, '  ').length / 2), 4), number: m[2] || null, text: m[3] });
        } else if (lines[i].trim() && /^\s{2,}/.test(lines[i]) && !FENCE.test(lines[i])) {
          items[items.length - 1].text += `\n${lines[i].trim()}`;
        } else if (!(!lines[i].trim() && ITEM.test(lines[i + 1] || ''))) break;
        i += 1;
      }
      blocks.push({ type: 'list', items });
      continue;
    }
    if (QUOTE.test(line)) {
      const quote = [];
      while (i < lines.length && QUOTE.test(lines[i])) { quote.push(lines[i].match(QUOTE)[1]); i += 1; }
      blocks.push({ type: 'quote', text: quote.join('\n') });
      continue;
    }
    const para = [line];
    i += 1;
    while (i < lines.length && lines[i].trim() && !FENCE.test(lines[i]) && !HEADING.test(lines[i]) && !RULE.test(lines[i])
      && !ITEM.test(lines[i]) && !QUOTE.test(lines[i]) && !isTable(lines, i)) { para.push(lines[i]); i += 1; }
    blocks.push({ type: 'para', text: para.join('\n') });
  }
  return blocks;
};

const Block = ({ block, variant }) => {
  switch (block.type) {
    case 'heading':
      return (
        <Typography dir="auto" component={`h${Math.min(block.level + 1, 6)}`} variant={variant === 'body2' ? 'subtitle2' : block.level <= 2 ? 'h6' : 'subtitle1'} sx={{ fontWeight: 700, mt: 1 }}>
          {inline(block.text)}
        </Typography>
      );
    case 'rule':
      return <Box sx={{ borderTop: 1, borderColor: 'divider' }} />;
    case 'code':
      return (
        <Box component="pre" dir="ltr" sx={{ m: 0, p: 1.5, borderRadius: 1, overflowX: 'auto', bgcolor: 'action.hover', fontFamily: 'monospace', fontSize: 13 }}>
          {block.text}
        </Box>
      );
    case 'quote':
      return (
        <Typography dir="auto" variant={variant} color="text.secondary" sx={{ whiteSpace: 'pre-wrap', borderInlineStart: 3, borderColor: 'divider', paddingInlineStart: 1.5 }}>
          {inline(block.text)}
        </Typography>
      );
    case 'list':
      return (
        <Stack spacing={0.5} role="list">
          {block.items.map((item, i) => (
            <Box key={i} role="listitem" dir="auto" sx={{ display: 'flex', gap: 1, marginInlineStart: item.depth * 2.5 }}>
              <Typography variant={variant} component="span" color="text.secondary" sx={{ flexShrink: 0, minWidth: 14 }}>
                {item.number ? `${item.number}.` : '•'}
              </Typography>
              <Typography variant={variant} component="div" sx={{ whiteSpace: 'pre-wrap', minWidth: 0, overflowWrap: 'anywhere' }}>
                {inline(item.text)}
              </Typography>
            </Box>
          ))}
        </Stack>
      );
    case 'table':
      return (
        <Box sx={{ overflowX: 'auto', maxWidth: '100%' }}>
          <Box
            component="table"
            dir="auto"
            sx={{
              borderCollapse: 'collapse',
              typography: 'body2',
              '& th, & td': { border: 1, borderColor: 'divider', px: 1.25, py: 0.75, verticalAlign: 'top' },
              '& th': { bgcolor: 'action.hover', fontWeight: 700 }
            }}
          >
            <thead>
              <tr>{block.head.map((c, i) => <th key={i} style={{ textAlign: block.align[i] }}>{inline(c)}</th>)}</tr>
            </thead>
            <tbody>
              {block.rows.map((row, r) => (
                <tr key={r}>{block.head.map((_, i) => <td key={i} style={{ textAlign: block.align[i] }}>{inline(row[i] || '')}</td>)}</tr>
              ))}
            </tbody>
          </Box>
        </Box>
      );
    default:
      return (
        <Typography dir="auto" variant={variant} sx={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
          {inline(block.text)}
        </Typography>
      );
  }
};

const hostOf = (url) => {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return url; }
};

const AiMarkdown = ({ text, sources = [], dense = false, textSx }) => {
  const blocks = useMemo(() => parseBlocks(text), [text]);
  return (
    <Stack
      spacing={dense ? 1 : 2}
      sx={{
        minWidth: 0,
        // the full page asks for larger text
        ...(textSx ? {
          '& .MuiTypography-body1': textSx,
          '& h2, & h3': { fontSize: { xs: 20, sm: 23 }, fontWeight: 600 },
          '& table': { fontSize: { xs: 16, sm: 18 } }
        } : {})
      }}
    >
      {blocks.map((block, i) => <Block key={i} block={block} variant={dense ? 'body2' : 'body1'} />)}
      {sources.length ? (
        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75, alignItems: 'center' }}>
          <Typography variant="caption" color="text.secondary">Sources</Typography>
          {sources.map((url) => (
            <Chip
              key={url}
              size="small"
              variant="outlined"
              icon={<WebIcon />}
              label={hostOf(url)}
              title={url}
              component="a"
              href={url}
              target="_blank"
              rel="noopener noreferrer"
              clickable
              sx={{ '& .MuiChip-icon': { color: 'text.secondary' } }}
            />
          ))}
        </Box>
      ) : null}
    </Stack>
  );
};

export default AiMarkdown;

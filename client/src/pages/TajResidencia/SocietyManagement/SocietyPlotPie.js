import React, { useEffect, useRef, useState } from 'react';
import { Box, Stack, Tooltip, Typography } from '@mui/material';
import { darken, lighten, useTheme } from '@mui/material/styles';

const fmt = (n) => (Number(n) || 0).toLocaleString('en-PK');
const share = (value, total) => `${((value / total) * 100).toFixed(2)}%`;
const HALF = Math.PI / 2;
const DEPTH = 15;
const HEIGHT = 400;
const LABEL_GAP = 17;

/** Box shown on a slice, as in the Taj ERP: name over bold count and share, tinted and framed in the slice's colour */
const sliceBox = (color) => {
  const frame = darken(color, 0.2);
  const fill = lighten(color, 0.82);
  // Pointer under the box: a frame-coloured triangle with the fill on top of it, only while the box is above the mouse
  const triangle = (size, top, tone) => ({
    content: '""', position: 'absolute', left: '50%', top, transform: 'translateX(-50%)',
    border: `${size}px solid transparent`, borderTopColor: tone, borderBottomWidth: 0
  });
  return {
    tooltip: {
      sx: {
        position: 'relative', bgcolor: fill, color: '#000', border: `2px solid ${frame}`, borderRadius: 0,
        boxShadow: '2px 2px 2px rgba(0,0,0,0.3)', px: 1.25, py: 0.5, textAlign: 'center', maxWidth: 'none', fontWeight: 400,
        '[data-popper-placement*="top"] > &::before': triangle(9, 'calc(100% + 2px)', frame),
        '[data-popper-placement*="top"] > &::after': triangle(7, '100%', fill)
      }
    }
  };
};

/**
 * Raised, tilted pie like the Taj ERP dashboard. Slices start at 12 o'clock, clockwise.
 * slices: [{ label, value, color }]. labelRoom: space kept for a label on each side of the pie;
 * when the page is too narrow for it the labels move under the pie.
 */
export default function SocietyPlotPie({ title, slices, labelRoom = 135 }) {
  const theme = useTheme();
  const boxRef = useRef(null);
  const [width, setWidth] = useState(0);

  useEffect(() => {
    const el = boxRef.current;
    if (!el) return undefined;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.floor(entry.contentRect.width)));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const shown = slices.filter((s) => s.value > 0);
  const total = shown.reduce((sum, s) => sum + s.value, 0);
  const narrow = width < labelRoom * 2 + 210;

  const cx = width / 2;
  const rx = Math.max(40, Math.min(215, narrow ? width / 2 - 8 : cx - labelRoom));
  const ry = rx * 0.66;
  const at = (angle, dy = 0, scale = 1) => [cx + rx * scale * Math.sin(angle), dy - ry * scale * Math.cos(angle)];

  let angle = 0;
  const parts = shown.map((s) => {
    const from = angle;
    // A single slice of 100% would start and end on the same point and draw nothing
    const to = from + Math.min((s.value / total) * Math.PI * 2, Math.PI * 2 - 0.0001);
    angle = to;
    const large = to - from > Math.PI ? 1 : 0;
    const face = `M${cx},0 L${at(from)} A${rx},${ry} 0 ${large} 1 ${at(to)} Z`;
    // Only the front half of the edge can be seen
    const a = Math.max(from, HALF);
    const b = Math.min(to, HALF * 3);
    const side = b > a
      ? `M${at(a)} A${rx},${ry} 0 0 1 ${at(b)} L${at(b, DEPTH)} A${rx},${ry} 0 0 0 ${at(a, DEPTH)} Z`
      : null;
    const mid = (from + to) / 2;
    return { ...s, face, side, mid, right: Math.sin(mid) >= 0 };
  });

  // Labels of one side are kept apart so small slices next to each other stay readable:
  // beside the back half they move up, beside the front half down, always away from the pie
  const labels = narrow ? [] : [true, false].flatMap((right) => {
    const list = parts.filter((p) => p.right === right)
      .map((p) => {
        const back = Math.cos(p.mid) > 0;
        const dy = back ? 0 : DEPTH;
        return { ...p, back, start: at(p.mid, dy), y: at(p.mid, dy, 1.12)[1], elbowX: at(p.mid, 0, 1.08)[0] };
      })
      .sort((p, q) => p.y - q.y);
    for (let i = list.length - 2; i >= 0; i -= 1) {
      if (list[i].back && list[i + 1].back) list[i].y = Math.min(list[i].y, list[i + 1].y - LABEL_GAP);
    }
    list.forEach((p, i) => { if (i && !p.back) p.y = Math.max(p.y, list[i - 1].y + LABEL_GAP); });
    return list;
  });

  // The drawing is centred on y = 0; it grows past the usual height when the labels need it
  const top = Math.min(-ry - 10, ...labels.map((p) => p.y - 12));
  const bottom = Math.max(ry + DEPTH + 10, ...labels.map((p) => p.y + 12));
  const height = narrow ? bottom - top : Math.max(HEIGHT, bottom - top);
  const offsetY = (height - top - bottom) / 2;

  return (
    <Box ref={boxRef} sx={{ width: '100%', minHeight: narrow ? 0 : HEIGHT }}>
      {!total ? <Typography variant="body2" color="text.secondary">No plots.</Typography> : null}
      {width && total ? (
        <svg width={width} height={height} role="img" aria-label={`${title} plots by status: ${shown.map((s) => `${s.label} ${share(s.value, total)}`).join(', ')}`} style={{ display: 'block' }}>
          <g transform={`translate(0 ${offsetY})`}>
            {parts.map((p) => (
              <Tooltip
                key={p.label}
                followCursor
                placement="top"
                enterTouchDelay={0}
                componentsProps={sliceBox(p.color)}
                title={(
                  <>
                    <Box sx={{ fontSize: 13 }}>{p.label}</Box>
                    <Box sx={{ fontSize: 17, lineHeight: 1.3 }}><b>{fmt(p.value)}</b> ({share(p.value, total)})</Box>
                  </>
                )}
              >
                <g>
                  {p.side ? (
                    <>
                      <path d={p.side} fill={p.color} />
                      <path d={p.side} fill="#000" fillOpacity={0.25} />
                    </>
                  ) : null}
                  <path d={p.face} fill={p.color} stroke={theme.palette.background.paper} strokeWidth={1} strokeLinejoin="round" />
                </g>
              </Tooltip>
            ))}
            {labels.map((p) => {
              const dir = p.right ? 1 : -1;
              const endX = p.elbowX + dir * 12;
              return (
                <g key={p.label} pointerEvents="none">
                  <polyline
                    points={`${p.start} ${p.elbowX},${p.y} ${endX},${p.y}`}
                    fill="none"
                    stroke={theme.palette.text.disabled}
                  />
                  <text x={endX + dir * 4} y={p.y + 4} textAnchor={p.right ? 'start' : 'end'} fontSize={12} fill={theme.palette.text.primary}>
                    {`${p.label}: ${share(p.value, total)}`}
                  </text>
                </g>
              );
            })}
          </g>
        </svg>
      ) : null}
      {narrow && total ? (
        <Stack direction="row" flexWrap="wrap" useFlexGap columnGap={2} rowGap={0.5} sx={{ mt: 1 }}>
          {parts.map((p) => (
            <Stack key={p.label} direction="row" alignItems="center" spacing={0.75}>
              <Box sx={{ width: 10, height: 10, bgcolor: p.color }} />
              <Typography variant="caption">{`${p.label}: ${share(p.value, total)}`}</Typography>
            </Stack>
          ))}
        </Stack>
      ) : null}
    </Box>
  );
}

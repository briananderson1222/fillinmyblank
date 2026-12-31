import { useEffect, useImperativeHandle, useState } from 'react';
import { Text } from 'react-native';
import { palette, type Frame } from './frames';
import { ink, paper } from '../card-motion';
import { caption, type ImageProps } from './image';

// The exact PNG shown here is the only payload passed to the browser.
async function render(line: string, frame: Frame, tint: ImageProps['tint']) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1080;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error();
  const { art, color, accent } = palette(frame, tint);
  const illustration = new Image();
  const source = art ?? require('../../assets/crown.png');
  illustration.src = typeof source === 'string' ? source : source.uri;
  await Promise.all([illustration.decode(), document.fonts.ready]);
  function rect(x: number, y: number, w: number, h: number, r: number, color: string) {
    if (!ctx) return;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
    ctx.fill();
  }
  rect(0, 0, 1080, 1080, 0, color);
  ctx.textAlign = 'center';
  if (art) {
    ctx.drawImage(illustration, 0, 0, 1080, 540);
  } else {
    ctx.fillStyle = ink;
    ctx.font = '56px Slab, serif';
    ctx.fillText('FILL IN MY BLANK', 540, 104);
    ctx.drawImage(illustration, 355, 130, 370, 352);
    ctx.font = '92px serif';
    for (const [x, y] of [
      [225, 325],
      [826, 262],
    ]) {
      ctx.fillStyle = ink;
      ctx.fillText('✦', x, y);
      ctx.fillStyle = paper;
      ctx.fillText('✦', x + 38, y + 96, 46);
    }
  }
  rect(67, 493, 946, 508, 56, ink);
  rect(79, 505, 922, 463, 46, paper);
  rect(305, 458, 470, 88, 28, ink);
  rect(313, 466, 454, 66, 20, accent);
  ctx.font = '900 32px sans-serif';
  ctx.fillStyle = ink;
  ctx.fillText('★ WINNING MOMENT', 540, 511);
  for (let size = 87; size >= 28; size--) {
    ctx.font = `${size}px Slab, serif`;
    const rows: string[] = [];
    let row = '';
    for (const word of line.split(' ')) {
      const next = row ? `${row} ${word}` : word;
      if (row && ctx.measureText(next).width > 810) {
        rows.push(row);
        row = word;
      } else row = next;
    }
    rows.push(row);
    const step = size * 1.31;
    if (rows.length * step > 355) continue;
    for (const [i, text] of rows.entries())
      ctx.fillText(text, 540, 750 + size * 0.31 + (i - (rows.length - 1) / 2) * step, 810);
    // Encode this fixed-size still once per choice. Browser idle scheduling
    // can hold toBlob callbacks for seconds while switching frames.
    const binary = atob(canvas.toDataURL('image/png').split(',')[1]);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return new File([bytes], 'fill-in-my-blank.png', { type: 'image/png', lastModified: 0 });
  }
  throw new Error();
}

export function Poster({ tint, card, frame, ref, onReady }: ImageProps) {
  const line = caption(card);
  const [png, setPng] = useState<{ file: File; url: string }>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    let url: string | undefined;
    render(line, frame, tint)
      .then((file) => {
        if (!active) return;
        url = URL.createObjectURL(file);
        setPng({ file, url });
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [line, frame, tint]);
  useImperativeHandle(
    ref,
    () => ({
      async share() {
        if (!png || !navigator.canShare?.({ files: [png.file] })) throw new Error();
        await navigator.share({ files: [png.file] });
      },
      download() {
        if (!png) throw new Error();
        const a = document.createElement('a');
        a.href = png.url;
        a.download = png.file.name;
        a.click();
      },
    }),
    [png],
  );
  return (
    <>
      <div style={{ aspectRatio: '1', width: '100%' }}>
        {png && (
          <img onLoad={onReady} alt="" src={png.url} style={{ width: '100%', height: 'auto' }} />
        )}
      </div>
      {failed && (
        <Text accessibilityRole="alert">
          Couldn’t create the share card. Close this preview and try again.
        </Text>
      )}
      <Text style={{ color: ink, fontSize: 16, textAlign: 'center', marginTop: 8 }}>{line}</Text>
    </>
  );
}

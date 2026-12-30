import { useEffect, useImperativeHandle, useState } from 'react';
import { Text } from 'react-native';
import { gold, ink, mint, paper } from '../card-motion';
import { caption, type ImageProps } from './image';

// The exact PNG shown here is the only payload passed to the browser.
async function render(line: string) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1080;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error();
  const crown = new Image();
  const source = require('../../assets/crown.png');
  crown.src = typeof source === 'string' ? source : source.uri;
  await Promise.all([crown.decode(), document.fonts.ready]);
  function rect(x: number, y: number, w: number, h: number, r: number, color: string) {
    if (!ctx) return;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
    ctx.fill();
  }
  rect(0, 0, 1080, 1080, 0, mint);
  ctx.fillStyle = ink;
  ctx.font = '56px Slab, serif';
  ctx.textAlign = 'center';
  ctx.fillText('FILL IN MY BLANK', 540, 104);
  ctx.drawImage(crown, 355, 130, 370, 352);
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
  rect(67, 493, 946, 508, 56, ink);
  rect(79, 505, 922, 463, 46, paper);
  rect(305, 458, 470, 88, 28, ink);
  rect(313, 466, 454, 66, 20, gold);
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
    return new File(
      [
        await new Promise<Blob>((resolve, reject) =>
          canvas.toBlob((blob) => (blob ? resolve(blob) : reject()), 'image/png'),
        ),
      ],
      'fill-in-my-blank.png',
      { type: 'image/png', lastModified: 0 },
    );
  }
  throw new Error();
}

export function Poster({ card, ref, onReady }: ImageProps) {
  const line = caption(card);
  const [png, setPng] = useState<{ file: File; url: string }>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    let url: string | undefined;
    render(line)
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
  }, [line]);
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
      {png && (
        <img onLoad={onReady} alt="" src={png.url} style={{ width: '100%', height: 'auto' }} />
      )}
      {failed && (
        <Text accessibilityRole="alert">
          Couldn’t create the share card. Close this preview and try again.
        </Text>
      )}
      <Text style={{ color: ink, fontSize: 16 }}>{line}</Text>
    </>
  );
}

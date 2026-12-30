import { useCallback, useEffect, useRef, useState } from 'react';
import { Image, Platform, Text, View } from 'react-native';
import { mint } from '../../card-motion';
import { useDismissOnBack } from '../../feedback/back';
import { Button, Tool, s } from '../play';
import { isPortrait, square, type Adjustment, type Picture, type Square } from './crop';
import { pick } from './local';
import { savePortrait } from './store';

const adjustments = [
  ['left', 'Move crop left', '←'],
  ['right', 'Move crop right', '→'],
  ['up', 'Move crop up', '↑'],
  ['down', 'Move crop down', '↓'],
  ['closer', 'Zoom in', '+'],
  ['wider', 'Zoom out', '−'],
] as const;

export function PortraitEditor({
  owner,
  photo,
  change,
  disabled,
}: {
  owner: string;
  photo?: string;
  change: (photo?: string) => void;
  disabled: boolean;
}) {
  const source = useRef<Picture | undefined>(undefined);
  const [draft, setDraft] = useState<{ rect: Square; uri: string; picture: Picture }>();
  const [working, setWorking] = useState(false);
  const [message, setMessage] = useState('');
  const mounted = useRef(false);
  const discard = useCallback(() => {
    source.current?.release();
    source.current = undefined;
  }, []);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      discard();
    };
  }, [discard]);

  function cancel() {
    discard();
    setDraft(undefined);
    setMessage('');
  }
  useDismissOnBack(!!draft && !working, cancel);

  async function preview(action?: Adjustment) {
    if (working || disabled) return;
    setWorking(true);
    setMessage('');
    try {
      const picture = source.current ?? (await pick());
      if (!picture) return;
      if (!mounted.current) return picture.release();
      source.current = picture;
      const rect = square(picture, draft?.rect, action);
      const uri = await picture.crop(rect);
      if (!isPortrait(uri)) throw new Error();
      if (mounted.current) setDraft({ rect, uri, picture });
    } catch {
      if (!draft) discard();
      setMessage('Couldn’t crop that photo. Try a JPG or PNG up to 12 MB.');
    } finally {
      setWorking(false);
    }
  }

  function commit(next?: string) {
    try {
      savePortrait(owner, next);
      change(next);
      cancel();
      setMessage(next ? 'Photo saved here.' : 'Photo removed. Your avatar is back.');
    } catch {
      setMessage('Couldn’t update this photo. Check your device storage and try again.');
    }
  }

  const blocked = disabled || working;
  return (
    <View style={{ gap: 4 }}>
      <Text style={[s.light, { color: mint, fontWeight: '800' }]}>
        {Platform.OS === 'web'
          ? 'Photo · This device only · Current tab'
          : 'Photo · This device only'}
      </Text>
      <Text style={s.light}>
        Only you see this photo. It’s never uploaded and clears when you sign out.
      </Text>
      {draft ? (
        <>
          <Image
            accessibilityLabel="Photo crop preview"
            source={{ uri: draft.uri }}
            style={{ width: 112, height: 112, borderRadius: 56, alignSelf: 'center' }}
          />
          <View style={[s.actionRow, { columnGap: 0 }]}>
            {adjustments.map(([action, label, caption]) => {
              const next = square(draft.picture, draft.rect, action);
              const same =
                next.originX === draft.rect.originX &&
                next.originY === draft.rect.originY &&
                next.width === draft.rect.width;
              return (
                <Tool
                  key={action}
                  label={label}
                  caption={caption}
                  act={() => preview(action)}
                  disabled={blocked || same}
                />
              );
            })}
          </View>
          <View style={s.actionRow}>
            <Button title="Use photo" act={() => commit(draft.uri)} disabled={blocked} />
            <Tool label="Cancel crop" act={cancel} disabled={working} />
          </View>
        </>
      ) : (
        <View style={[s.actionRow, { justifyContent: 'flex-start' }]}>
          <Tool
            label={photo ? 'Change photo' : 'Choose photo'}
            symbol="photo"
            fallback="▧"
            act={() => preview()}
            disabled={blocked}
          />
          {photo && <Tool label="Remove photo" act={() => commit()} disabled={blocked} />}
        </View>
      )}
      {(working || !!message) && (
        <Text accessibilityLiveRegion="polite" style={s.light}>
          {working ? 'Preparing photo…' : message}
        </Text>
      )}
    </View>
  );
}

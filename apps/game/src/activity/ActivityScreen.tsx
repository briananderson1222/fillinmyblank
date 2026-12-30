import type { ActivityFeed, ActivityItem, NotificationPreferences } from '@fimb/contracts';
import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { enablePush, forgetPush, supportsPush } from './push';
import { gold, ink, mint, paper } from '../card-motion';

const labels: Record<ActivityItem['kind'], string> = {
  answered: 'You sent a card',
  judged: 'You picked a winner',
  won: 'Your card won!',
  reaction_received: 'Someone reacted to your card',
  daily_completed: 'You finished the daily challenge',
  turn_ready: 'A turn opened up',
};

type Props = {
  playerId: string;
  token: string;
  request: <T>(path: string, token: string, payload?: unknown) => Promise<T>;
  onOpen: (circleId: string) => void;
};

function Button({
  label,
  act,
  disabled = false,
  primary = false,
}: {
  label: string;
  act: () => void;
  disabled?: boolean;
  primary?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={act}
      style={({ pressed }) => [
        s.button,
        primary && s.save,
        { opacity: pressed || disabled ? 0.55 : 1 },
      ]}
    >
      <Text style={s.label}>{label}</Text>
    </Pressable>
  );
}

function hourLabel(hour: number) {
  return `${String(hour).padStart(2, '0')}:00`;
}

function Hour({
  label,
  hour,
  change,
}: {
  label: string;
  hour: number;
  change: (hour: number) => void;
}) {
  return (
    <View style={s.row}>
      <Text style={s.label}>
        {label} {hourLabel(hour)}
      </Text>
      <View style={s.row}>
        {[-1, 1].map((delta) => (
          <Pressable
            key={delta}
            accessibilityRole="button"
            accessibilityLabel={label + (delta < 0 ? ' one hour earlier' : ' one hour later')}
            style={s.button}
            onPress={() => change((hour + delta + 24) % 24)}
          >
            <Text style={s.label}>{delta < 0 ? '−' : '+'}</Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

export function ActivityScreen(props: Props) {
  return <Panel key={props.playerId} {...props} />;
}

function Panel({ token, request, onOpen }: Props) {
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const [reload, setReload] = useState(0);
  const [settings, setSettings] = useState(false);
  const [feed, setFeed] = useState<ActivityFeed>();
  const [draft, setDraft] = useState<NotificationPreferences>();
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(true);
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  useEffect(() => {
    let active = true;
    setBusy(true);
    setStatus(reload ? 'Refreshing activity…' : 'Loading activity…');
    request<ActivityFeed>('activity', token)
      .then((data) => {
        if (!active) return;
        setFeed(data);
        setDraft(
          data.preferences.revision ? data.preferences : { ...data.preferences, timeZone: zone },
        );
        setStatus('');
      })
      .catch(() => {
        if (!active) return;
        setFeed(undefined);
        setDraft(undefined);
        setStatus('Could not load activity. Please refresh.');
      })
      .finally(() => {
        if (active) setBusy(false);
      });
    return () => {
      active = false;
    };
  }, [reload, token, request, zone]);

  const offer = feed?.push && supportsPush(feed.push) ? feed.push : undefined;
  const canEnable =
    !!draft?.revision &&
    (draft.reminders || draft.digest) &&
    !draft.muted &&
    draft === feed?.preferences;
  async function register() {
    if (!draft || !offer || busy || !canEnable) return;
    setBusy(true);
    setStatus('Checking device permission…');
    try {
      const ok = await enablePush(offer, token, draft.revision, () => mounted.current);
      if (ok) {
        setFeed((f) => f && { ...f, push: { ...offer, registered: true } });
        setStatus('Notifications enabled on this device for 28 days.');
      } else setStatus('Allow notifications in device settings to enable alerts.');
    } catch {
      setStatus('Could not enable notifications. Refresh and try again.');
    } finally {
      setBusy(false);
    }
  }
  async function save(unsubscribe = false) {
    if (!draft || busy) return;
    setBusy(true);
    setStatus('Saving…');
    try {
      const saved = await request<NotificationPreferences>(
        unsubscribe ? 'activity/unsubscribe' : 'activity/preferences',
        token,
        unsubscribe ? {} : draft,
      );
      const off = !saved.reminders && !saved.digest;
      if (off) await forgetPush().catch(() => {});
      setFeed(
        (f) =>
          f && {
            ...f,
            preferences: saved,
            push: off && f.push ? { ...f.push, registered: false } : f.push,
          },
      );
      setDraft(saved);
      setStatus(unsubscribe ? 'Unsubscribed from all notifications.' : 'Preferences saved.');
    } catch {
      setStatus('Could not save. Refresh to check your settings.');
    } finally {
      setBusy(false);
    }
  }
  function edit(changes: Partial<NotificationPreferences>) {
    if (!draft || busy) return;
    setDraft({ ...draft, ...changes });
    setStatus('');
  }

  return (
    <View style={[s.screen, s.content]}>
      <View style={s.row}>
        <Text accessibilityRole="header" style={s.title}>
          Activity
        </Text>
        <Button label="Refresh" disabled={busy} act={() => setReload((n) => n + 1)} />
      </View>
      {!!status && (
        <Text accessibilityLiveRegion="polite" style={s.body}>
          {status}
        </Text>
      )}
      {draft && (
        <Button
          label={settings ? 'Back to activity' : 'Notification settings'}
          act={() => setSettings(!settings)}
        />
      )}
      {draft && settings && (
        <View style={s.panel}>
          <Text accessibilityRole="header" style={s.title}>
            Notifications
          </Text>
          <Text style={s.body}>
            {offer
              ? 'Save your choices, then enable alerts on one device for 28 days. Expo delivers a generic message without game details.'
              : 'Choose what you’d like to hear about. Push registration is unavailable here.'}
          </Text>
          {(
            [
              ['reminders', 'Remind me after two hours'],
              ['digest', 'Morning recap of wins, reactions and daily challenges'],
              ['muted', 'Mute all notifications'],
            ] as const
          ).map(([key, label]) => (
            <Pressable
              key={key}
              accessibilityRole="switch"
              aria-checked={draft[key]}
              accessibilityLabel={label}
              disabled={busy}
              onPress={() => edit({ [key]: !draft[key] })}
              style={[s.row, s.toggle]}
            >
              <Text style={[s.label, s.grow]}>{label}</Text>
              <Text style={[s.label, s.badge, draft[key] && s.on]}>
                {draft[key] ? 'On' : 'Off'}
              </Text>
            </Pressable>
          ))}
          <Text style={s.label}>Quiet hours · {draft.timeZone}</Text>
          {draft.timeZone !== zone && (
            <Button label={`Use ${zone}`} act={() => edit({ timeZone: zone })} disabled={busy} />
          )}
          <Hour
            label="From"
            hour={draft.quietStart}
            change={(quietStart) => edit({ quietStart })}
          />
          <Hour label="Until" hour={draft.quietEnd} change={(quietEnd) => edit({ quietEnd })} />
          {draft.quietStart === draft.quietEnd && <Text style={s.body}>Quiet hours are off.</Text>}
          <Button label="Save settings" primary disabled={busy} act={() => save()} />
          {offer && (
            <>
              {!canEnable && (
                <Text style={s.body}>
                  Save at least one alert with mute off to enable this device.
                </Text>
              )}
              <Button
                label={offer.registered ? 'Renew on this device' : 'Enable on this device'}
                disabled={busy || !canEnable}
                act={register}
              />
            </>
          )}
          <Button label="Unsubscribe from all" disabled={busy} act={() => save(true)} />
        </View>
      )}
      {feed && !settings && (
        <>
          <Text accessibilityRole="header" style={s.title}>
            Last two weeks
          </Text>
          {!feed.items.length && (
            <Text style={s.body}>No activity yet. Your turns and results will appear here.</Text>
          )}
          {feed.items.map(({ kind, circleId, occurredAt }, i) => {
            const content = (
              <>
                <Text style={s.label}>{labels[kind]}</Text>
                <Text style={s.body}>{new Date(occurredAt).toLocaleString()}</Text>
              </>
            );
            const key = `${kind}-${occurredAt}-${i}`;
            return circleId ? (
              <Pressable
                key={key}
                accessibilityRole="button"
                accessibilityHint="Open this game"
                style={s.panel}
                onPress={() => onOpen(circleId)}
              >
                {content}
                <Text style={s.label}>Open game →</Text>
              </Pressable>
            ) : (
              <View key={key} style={s.panel}>
                {content}
              </View>
            );
          })}
        </>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  screen: { backgroundColor: paper },
  content: { padding: 16, gap: 14, width: '100%', maxWidth: 560, alignSelf: 'center' },
  title: { color: ink, fontWeight: '900', fontSize: 23 },
  body: { color: ink, fontSize: 16 },
  label: { color: ink, fontSize: 16, fontWeight: '800' },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 8,
  },
  grow: { flex: 1 },
  panel: {
    borderColor: ink,
    borderWidth: 2,
    borderRadius: 18,
    backgroundColor: '#fffdf7',
    padding: 14,
    gap: 10,
  },
  toggle: { minHeight: 48 },
  badge: { backgroundColor: paper, borderRadius: 12, padding: 8 },
  on: { backgroundColor: mint },
  button: {
    minWidth: 48,
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
    borderColor: ink,
    borderWidth: 1.5,
    borderRadius: 14,
    paddingHorizontal: 10,
  },
  save: { backgroundColor: gold },
});

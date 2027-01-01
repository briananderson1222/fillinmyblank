import { createContext, type ReactNode, useContext, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { actionTarget } from '../action-target';
import { ink, mint, paper } from '../card-motion';

// A guest agrees before creating a profile. Dashboard edits reuse that agreement
// for the same player until sign-out or reload, including after solo practice.
export const RulesSession = createContext<{
  accepted: boolean;
  set: (value: boolean) => void;
} | null>(null);

export function CommunityRules({
  busy,
  children,
}: {
  busy: boolean;
  children: (agreed: boolean) => ReactNode;
}) {
  const session = useContext(RulesSession);
  const [prompt] = useState(!session?.accepted);
  const [local, setLocal] = useState(false);
  if (!prompt) return children(true);
  const agreed = session?.accepted ?? local;
  const setAgreed = session?.set ?? setLocal;
  const label = 'I agree to the community rules';
  return (
    <>
      <View style={s.panel}>
        <Text accessibilityRole="header" style={s.bold}>
          Community rules
        </Text>
        <Text style={s.text}>
          Keep names and play friendly. No hate, bullying, threats, sexual content, impersonation,
          spam or personal details.
        </Text>
        <Text selectable style={s.text}>
          Use Group safety to report a name or block a player. For help, email hello@kontourai.io.
        </Text>
        {Platform.OS === 'web' ? (
          <label
            style={{
              display: 'flex',
              alignItems: 'center',
              alignSelf: 'flex-start',
              minHeight: 48,
              gap: 8,
              cursor: 'pointer',
            }}
          >
            <input
              type="checkbox"
              checked={agreed}
              disabled={busy}
              onChange={(event) => setAgreed(event.currentTarget.checked)}
              style={{ width: 23, height: 23, margin: 0, flexShrink: 0, accentColor: ink }}
            />
            <Text style={[s.bold, { flexShrink: 1 }]}>{label}</Text>
          </label>
        ) : (
          <Pressable
            accessibilityRole="checkbox"
            accessibilityLabel={label}
            accessibilityState={{ checked: agreed, disabled: busy }}
            disabled={busy}
            onPress={() => setAgreed(!agreed)}
            style={({ pressed }) => [s.check, pressed && { opacity: 0.65 }]}
          >
            <View aria-hidden style={[s.box, agreed && { backgroundColor: mint }]}>
              <Text style={s.bold}>{agreed ? '✓' : ''}</Text>
            </View>
            <Text style={[s.bold, { flexShrink: 1 }]}>{label}</Text>
          </Pressable>
        )}
      </View>
      {children(agreed)}
    </>
  );
}

const s = StyleSheet.create({
  panel: { backgroundColor: paper, borderRadius: 12, paddingHorizontal: 10, paddingTop: 9, gap: 4 },
  text: { fontSize: 14, color: ink },
  bold: { fontSize: 15, fontWeight: '800', color: ink },
  check: { ...actionTarget, flexDirection: 'row', alignItems: 'center', gap: 8 },
  box: {
    minWidth: 23,
    minHeight: 23,
    borderWidth: 2,
    borderRadius: 5,
    borderColor: ink,
    justifyContent: 'center',
    alignItems: 'center',
  },
});
